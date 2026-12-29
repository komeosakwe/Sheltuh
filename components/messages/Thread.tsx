"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState, Notice } from "@/components/ui/Section";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { ApiError, type GetToken } from "@/lib/api/client";
import {
  blockMember,
  declineConversation,
  getMessages,
  markConversationRead,
  reportMember,
  sendMessage,
  unblockMember,
} from "@/lib/api/messages";
import type { ConversationSummary, MessageRecord, ReportReason } from "@/lib/api/types";
import { endSentence } from "@/lib/display-name";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import Composer, { type SendOutcome } from "./Composer";
import MessageList from "./MessageList";
import ReportDialog, { type ReportOutcome } from "./ReportDialog";
import {
  BLOCK_EFFECT,
  COMPOSER_BAR_CLASS,
  errorText,
  loadErrorMessage,
  messagingError,
  tallInlineLinkClass,
  THREAD_ACTION_CLASS,
  THREAD_HEADER_CLASS,
  THREAD_HEADER_ROW_CLASS,
  THREAD_MESSAGES_CLASS,
  THREAD_PAGE_CLASS,
  THREAD_STATE_CLASS,
  scrollThreadToEnd,
  THREAD_POLL_MS,
  threadHref,
} from "./shared";
import ThreadTitle from "./ThreadTitle";
import { useRefreshInbox } from "./InboxSync";
import { useUnread } from "./UnreadProvider";
import { LoadingState } from "@/components/ui/ProgressLoader";

const LOAD_ERROR = "Couldn’t load this conversation.";
const EARLIER_ERROR = "Couldn’t load earlier messages.";
const POLL_ERROR = "Couldn’t check for new messages. We’ll try again shortly.";
const SEND_ERROR = "Couldn’t send that. Try again.";
const SEND_RATE_LIMITED = "You’ve sent a lot of messages in the last hour. Take a break and try again a bit later.";
const BLOCK_RATE_LIMITED =
  "You’ve blocked a lot of people today. Try again tomorrow, or email support@sheltuh.com.au if someone is bothering you.";
const REPORT_RATE_LIMITED = "You’ve sent a lot of reports today. If it’s urgent, email support@sheltuh.com.au.";
const REPORT_ERROR = "Couldn’t send your report. Try again.";
/** Polling for newer messages follows at most this many pages in one go (50 each). */
const MAX_POLL_PAGES = 3;

interface ThreadData {
  conversation: ConversationSummary;
  messages: MessageRecord[];
  /** Older messages exist before the first one loaded. */
  hasEarlier: boolean;
}

type View =
  | { status: "loading" }
  | { status: "error"; message: string }
  /**
   * Not there for this member (404): hidden, blocked by either side, the
   * other member suspended, or gone. All look the same, and nothing here
   * claims which.
   */
  | { status: "unavailable" }
  | { status: "declined"; name: string }
  | { status: "blocked"; name: string; blockId: string }
  | { status: "ready"; data: ThreadData };

type Focus =
  | "heading"
  | "reported"
  | "block-cancel"
  | "block"
  | "decline-cancel"
  | "decline"
  | { messageId: string };

function merge(existing: MessageRecord[], incoming: MessageRecord[], where: "before" | "after") {
  const known = new Set(existing.map((m) => m.messageId));
  const fresh = incoming.filter((m) => !known.has(m.messageId));
  return { fresh, messages: where === "before" ? [...fresh, ...existing] : [...existing, ...fresh] };
}

function waitingNote(name: string) {
  return `You can send more once ${name} replies.`;
}

/**
 * /messages/[conversationId]: one conversation. Messages oldest first, with
 * "Load earlier messages" at the top and the composer stuck to the foot of
 * the screen. New messages are checked every 10s while the tab is visible
 * and focused (paused otherwise), and announced in the page's one polite
 * live region. Block, Report and (for a request) Decline are in the header;
 * after declining or blocking, Report (and Block) stay available.
 *
 * Ordering: a view change made by the member (block, decline, unblock, the
 * conversation going away) starts a new "generation"; a check for new or
 * earlier messages that began before it is ignored when it lands. A status
 * the member changed locally (accepting by replying) isn't undone by a check
 * that began before the change.
 */
export default function Thread({ conversationId, getToken }: { conversationId: string; getToken: GetToken }) {
  const unread = useUnread();
  const refreshUnread = unread?.refresh;
  // The conversation list beside this thread (MessagesFrame) reloads after anything that changes
  // this conversation's row: read, sent, accepted, declined, blocked, unblocked or gone.
  const refreshInbox = useRefreshInbox();
  const returnTo = threadHref(conversationId);

  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; view: View } | null>(null);
  const view: View = result?.attempt === attempt ? result.view : { status: "loading" };
  const data = view.status === "ready" ? view.data : null;

  // Keyed, so the same words twice in a row ("New message from Sam.") are announced twice.
  const [announcement, setAnnouncementState] = useState({ text: "", n: 0 });
  const setAnnouncement = useCallback(
    (text: string) => setAnnouncementState((current) => ({ text, n: current.n + 1 })),
    [],
  );
  const [pollError, setPollError] = useState<string | null>(null);
  const [earlierBusy, setEarlierBusy] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<"block" | "decline" | null>(null);
  const [actionBusy, setActionBusy] = useState<"block" | "decline" | "unblock" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reported, setReported] = useState(false);

  const dataRef = useRef<ThreadData | null>(null);
  const viewStatusRef = useRef<View["status"]>("loading");
  /** Bumped by every view change the member causes: results of work started before it are dropped. */
  const generationRef = useRef(0);
  /** Bumped when the member changes the conversation's status locally (accepting, or a 409 correcting it). */
  const statusVersionRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reportedRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const pendingScroll = useRef<"initial" | "new" | null>(null);
  /** The messages list's height after the last committed render: what a poll or send added is the growth since. */
  const listHeight = useRef(0);

  // Layout effects, so they're current at commit: a click or a poll never sees the previous render.
  useLayoutEffect(() => {
    dataRef.current = data;
    viewStatusRef.current = view.status;
  }, [data, view.status]);

  const name = data?.conversation.otherDisplayName;
  useEffect(() => {
    if (name) document.title = `${name} — Messages — Sheltüh`;
  }, [name]);

  const show = useCallback(
    (next: View) => {
      generationRef.current += 1;
      setResult({ attempt, view: next });
    },
    [attempt],
  );
  const update = useCallback(
    (change: (d: ThreadData) => ThreadData) =>
      setResult((current) =>
        current && current.attempt === attempt && current.view.status === "ready"
          ? { attempt, view: { status: "ready", data: change(current.view.data) } }
          : current,
      ),
    [attempt],
  );

  /**
   * The conversation went away (404). From a background check, only while
   * the conversation is on screen (never over a "declined" or "blocked"
   * confirmation); from the member's own action, always. Focus moves to the
   * explanation if it was in the thread (whatever it was on has just
   * disappeared), never if it was somewhere else on the page.
   */
  const lose = useCallback(
    (fromAction = false) => {
      if (!fromAction && viewStatusRef.current !== "ready") return;
      const active = document.activeElement;
      const focusWasHere = !active || active === document.body || Boolean(rootRef.current?.contains(active));
      show({ status: "unavailable" });
      if (focusWasHere) pendingFocus.current = "heading";
      refreshUnread?.();
      refreshInbox();
    },
    [show, refreshUnread, refreshInbox],
  );

  const markRead = useCallback(
    (lastMessageId: string | undefined) => {
      markConversationRead(conversationId, getToken, lastMessageId).then(
        () => {
          update((d) => ({ ...d, conversation: { ...d.conversation, unread: false } }));
          refreshUnread?.();
          refreshInbox();
        },
        // Not shown: nothing the person can do about it. `unread` stays true,
        // so the next check for new messages tries again.
        () => undefined,
      );
    },
    [conversationId, getToken, update, refreshUnread, refreshInbox],
  );

  // First load (and Try again, and after unblocking).
  useEffect(() => {
    let cancelled = false;
    generationRef.current += 1;
    getMessages(conversationId, getToken).then(
      (page) => {
        if (cancelled) return;
        setResult({
          attempt,
          view: { status: "ready", data: { conversation: page.conversation, messages: page.items, hasEarlier: page.hasMore } },
        });
        pendingScroll.current = "initial";
        // Only while it's on screen: opened in a background tab, it's marked
        // read by the first check once the tab is looked at.
        if (page.conversation.unread && document.visibilityState === "visible") markRead(page.items.at(-1)?.messageId);
      },
      (err: unknown) => {
        if (cancelled) return;
        const next: View =
          err instanceof ApiError && err.status === 404
            ? { status: "unavailable" }
            : { status: "error", message: loadErrorMessage(err, LOAD_ERROR) };
        setResult({ attempt, view: next });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [conversationId, getToken, attempt, markRead]);

  // Focus and scroll after the render that caused them has committed.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (focus) {
      const items = listRef.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [];
      const target =
        focus === "heading"
          ? headingRef.current
          : focus === "reported"
            ? reportedRef.current
            : typeof focus === "string"
              ? document.getElementById(`thread-${focus}`)
              : Array.from(items).find((li) => li.dataset.messageId === focus.messageId);
      // Kept until its element exists: an earlier render's effects can run
      // first, and after unblocking the heading only exists once reloaded.
      if (target) {
        pendingFocus.current = null;
        target.focus();
      }
    }
    const scroll = pendingScroll.current;
    const height = listRef.current?.getBoundingClientRect().height ?? 0;
    const previousHeight = listHeight.current;
    listHeight.current = height;
    if (scroll && endRef.current) {
      pendingScroll.current = null;
      // New messages only scroll into view if the person was already at the bottom (of the messages
      // section from 768px, where it scrolls on its own; of the page below that). Everything a poll
      // added counts, not just the last bubble, so a reader at the end follows several at once.
      const added = scroll === "new" ? Math.max(0, height - previousHeight) : 0;
      scrollThreadToEnd(sectionRef.current, endRef.current, {
        force: scroll === "initial",
        instant: scroll === "initial",
        addedHeight: added,
      });
    }
  });

  /** The status to keep: the server's, unless the member changed it locally since `version`. */
  const settledStatus = useCallback(
    (incoming: ConversationSummary, local: ConversationSummary, version: number): ConversationSummary =>
      statusVersionRef.current === version ? incoming : { ...incoming, status: local.status },
    [],
  );

  const poll = useCallback(async () => {
    const current = dataRef.current;
    if (!current) return;
    const generation = generationRef.current;
    const statusVersion = statusVersionRef.current;
    let after = current.messages.at(-1)?.messageId;
    const fresh: MessageRecord[] = [];
    let conversation = current.conversation;
    try {
      for (let i = 0; i < MAX_POLL_PAGES; i++) {
        const page = await getMessages(conversationId, getToken, after ? { after } : {});
        conversation = page.conversation;
        fresh.push(...page.items);
        if (!page.hasMore || !after || page.items.length === 0) break;
        after = page.items.at(-1)?.messageId;
      }
    } catch (err) {
      if (generationRef.current !== generation) return;
      if (err instanceof ApiError && err.status === 404) lose();
      else setPollError(loadErrorMessage(err, POLL_ERROR));
      return;
    }
    // Blocked, declined or reloaded while this was in flight: it no longer applies.
    if (generationRef.current !== generation) return;
    setPollError(null);

    const latest = dataRef.current ?? current;
    const { fresh: added } = merge(latest.messages, fresh, "after");
    const incoming = added.filter((m) => !m.fromYou);
    update((d) => ({
      ...d,
      conversation: settledStatus(conversation, d.conversation, statusVersion),
      messages: merge(d.messages, fresh, "after").messages,
    }));
    if (added.length > 0) {
      setNewIds(new Set(added.map((m) => m.messageId)));
      pendingScroll.current = "new";
    }
    if (incoming.length > 0) {
      const from = conversation.otherDisplayName;
      setAnnouncement(incoming.length === 1 ? `New message from ${from}.` : `${incoming.length} new messages from ${from}.`);
    }
    if (conversation.unread || incoming.length > 0) markRead((added.at(-1) ?? latest.messages.at(-1))?.messageId);
  }, [conversationId, getToken, update, lose, markRead, setAnnouncement, settledStatus]);

  useVisibleInterval(poll, THREAD_POLL_MS, { enabled: view.status === "ready", requireFocus: true });

  async function loadEarlier() {
    const current = dataRef.current;
    const first = current?.messages[0]?.messageId;
    if (!current || !first || earlierBusy) return;
    const generation = generationRef.current;
    const statusVersion = statusVersionRef.current;
    setEarlierBusy(true);
    setEarlierError(null);
    try {
      const page = await getMessages(conversationId, getToken, { before: first });
      if (generationRef.current !== generation) return;
      const { fresh } = merge(dataRef.current?.messages ?? current.messages, page.items, "before");
      update((d) => ({
        ...d,
        conversation: settledStatus(page.conversation, d.conversation, statusVersion),
        messages: merge(d.messages, page.items, "before").messages,
        hasEarlier: page.hasMore,
      }));
      setAnnouncement(
        fresh.length === 0
          ? "No earlier messages."
          : `${fresh.length} earlier ${fresh.length === 1 ? "message" : "messages"} loaded.`,
      );
      if (fresh[0]) pendingFocus.current = { messageId: fresh[0].messageId };
    } catch (err) {
      if (generationRef.current !== generation) return;
      if (err instanceof ApiError && err.status === 404) lose();
      else setEarlierError(loadErrorMessage(err, EARLIER_ERROR));
    } finally {
      setEarlierBusy(false);
    }
  }

  /** `sendToken`: the composer's, bound to the account that wrote the message. */
  async function send(body: string, sendToken: GetToken): Promise<SendOutcome> {
    const current = dataRef.current;
    if (!current) return { ok: false, gone: true };
    const other = current.conversation.otherDisplayName;
    const generation = generationRef.current;
    try {
      const message = await sendMessage(conversationId, body, sendToken);
      if (generationRef.current !== generation) return { ok: false, gone: true };
      const accepting = dataRef.current?.conversation.status === "request_received";
      if (accepting) statusVersionRef.current += 1;
      update((d) => ({
        ...d,
        // Replying to a request accepts it.
        conversation: {
          ...d.conversation,
          status: d.conversation.status === "request_received" ? "active" : d.conversation.status,
          lastMessage: { preview: message.body.slice(0, 140), sentAt: message.sentAt, fromYou: true },
        },
        messages: merge(d.messages, [message], "after").messages,
      }));
      setNewIds(new Set([message.messageId]));
      refreshInbox();
      pendingScroll.current = "new";
      setAnnouncement(accepting ? `Message sent. You’re now chatting with ${endSentence(other)}` : "Message sent.");
      return { ok: true };
    } catch (err) {
      if (generationRef.current !== generation) return { ok: false, gone: true };
      const mapped = messagingError(err, { rateLimited: SEND_RATE_LIMITED, fallback: SEND_ERROR });
      switch (mapped.kind) {
        case "field":
          // Only the message is the person's to fix; any other field error is generic.
          return mapped.fields.body ? { ok: false, fieldError: mapped.fields.body } : { ok: false, message: SEND_ERROR };
        case "session":
          return { ok: false, session: true };
        case "unavailable":
          lose(true);
          return { ok: false, gone: true };
        case "conflict":
          // Their own request is still waiting (another tab, or a stale page).
          statusVersionRef.current += 1;
          update((d) => ({ ...d, conversation: { ...d.conversation, status: "request_sent" } }));
          return { ok: false, message: `Wait for ${other} to reply before sending another message.` };
        default:
          return { ok: false, message: mapped.message };
      }
    }
  }

  function openConfirm(kind: "block" | "decline") {
    setActionError(null);
    setConfirming(kind);
    pendingFocus.current = kind === "block" ? "block-cancel" : "decline-cancel";
  }

  function cancelConfirm() {
    const kind = confirming;
    setConfirming(null);
    setActionError(null);
    if (kind) pendingFocus.current = kind;
  }

  async function block(other: string) {
    if (actionBusy) return;
    setActionBusy("block");
    setActionError(null);
    try {
      const record = await blockMember({ conversationId }, getToken);
      show({ status: "blocked", name: other, blockId: record.blockId });
      setConfirming(null);
      setReported(false);
      pendingFocus.current = "heading";
      refreshUnread?.();
      refreshInbox();
    } catch (err) {
      const mapped = messagingError(err, { rateLimited: BLOCK_RATE_LIMITED, fallback: "Couldn’t block. Try again." });
      if (mapped.kind === "unavailable") {
        // A 404 also covers them having blocked you, a suspension or a deleted
        // conversation, so it never claims a block exists: the generic state.
        setConfirming(null);
        lose(true);
      } else setActionError(errorText(mapped, "Couldn’t block. Try again."));
    } finally {
      setActionBusy(null);
    }
  }

  async function unblock(blockId: string, other: string) {
    if (actionBusy) return;
    setActionBusy("unblock");
    setActionError(null);
    try {
      await unblockMember(blockId, getToken);
      setAnnouncement(`Unblocked ${endSentence(other)}`);
      setReported(false);
      pendingFocus.current = "heading";
      setAttempt((n) => n + 1);
      refreshInbox();
    } catch (err) {
      const mapped = messagingError(err, { rateLimited: "Try again in a few minutes.", fallback: "Couldn’t unblock. Try again." });
      setActionError(errorText(mapped, "Couldn’t unblock. Try again."));
    } finally {
      setActionBusy(null);
    }
  }

  async function decline() {
    const current = dataRef.current;
    if (!current || actionBusy) return;
    setActionBusy("decline");
    setActionError(null);
    try {
      await declineConversation(conversationId, getToken);
      show({ status: "declined", name: current.conversation.otherDisplayName });
      setConfirming(null);
      setReported(false);
      pendingFocus.current = "heading";
      refreshUnread?.();
      refreshInbox();
    } catch (err) {
      const mapped = messagingError(err, { rateLimited: "Try again in a few minutes.", fallback: "Couldn’t decline. Try again." });
      if (mapped.kind === "unavailable") lose(true);
      else setActionError(errorText(mapped, "Couldn’t decline. Try again."));
    } finally {
      setActionBusy(null);
    }
  }

  /** `reportToken`: the dialog's, bound to the account that wrote the report. */
  async function report(reason: ReportReason, details: string | undefined, reportToken: GetToken): Promise<ReportOutcome> {
    try {
      await reportMember({ conversationId, reason, details }, reportToken);
      setReportOpen(false);
      setReported(true);
      pendingFocus.current = "reported";
      return { ok: true };
    } catch (err) {
      const mapped = messagingError(err, { rateLimited: REPORT_RATE_LIMITED, fallback: REPORT_ERROR });
      if (mapped.kind === "unavailable") {
        setReportOpen(false);
        lose(true);
        return { ok: false, gone: true };
      }
      if (mapped.kind === "session") return { ok: false, session: true };
      if (mapped.kind === "field") {
        const { reason: reasonError, details: detailsError } = mapped.fields;
        return reasonError || detailsError
          ? { ok: false, fieldErrors: { reason: reasonError, details: detailsError } }
          : { ok: false, message: REPORT_ERROR };
      }
      return { ok: false, message: errorText(mapped, REPORT_ERROR) };
    }
  }

  const liveRegion = (
    <p role="status" className="sr-only">
      <span key={announcement.n}>{announcement.text}</span>
    </p>
  );
  const reportName =
    view.status === "ready"
      ? view.data.conversation.otherDisplayName
      : view.status === "declined" || view.status === "blocked"
        ? view.name
        : null;
  const reportDialog = reportName && (
    <ReportDialog open={reportOpen} otherName={reportName} onClose={() => setReportOpen(false)} onSubmit={report} returnTo={returnTo} />
  );

  if (view.status !== "ready") {
    return (
      <div ref={rootRef} className={THREAD_STATE_CLASS}>
        {renderOtherState(view)}
        {reportDialog}
        {liveRegion}
      </div>
    );
  }

  const { conversation, messages, hasEarlier } = view.data;
  const other = conversation.otherDisplayName;
  const status = conversation.status;

  return (
    <div ref={rootRef} className={THREAD_PAGE_CLASS}>
      <header className={THREAD_HEADER_CLASS}>
        <div className={THREAD_HEADER_ROW_CLASS}>
          <ThreadTitle name={other} event={conversation.event} headingRef={headingRef} />
          {renderSafetyButtons({ block: true })}
        </div>
        {confirming === "block" && renderBlockConfirm(other)}
        {actionError && confirming !== "decline" && <ActionErrorNotice message={actionError} returnTo={returnTo} />}
        {renderReported(other)}
      </header>

      <section ref={sectionRef} aria-labelledby="thread-messages-title" className={THREAD_MESSAGES_CLASS}>
        <h2 id="thread-messages-title" className="sr-only">
          Messages
        </h2>
        {hasEarlier && (
          <div className="flex flex-col items-center gap-3">
            {earlierError && <Notice tone="danger">{earlierError}</Notice>}
            <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} busy={earlierBusy} onClick={loadEarlier}>
              {earlierBusy ? "Loading…" : "Load earlier messages"}
            </Button>
          </div>
        )}
        <MessageList messages={messages} otherName={other} listRef={listRef} newFrom={newIds} />
        {status === "request_received" && renderRequestReceived(other)}
        {pollError && <p className="text-xs text-muted">{pollError}</p>}
        {/* The end of the messages, inside their scroll container. */}
        <div ref={endRef} />
      </section>

      <div className={COMPOSER_BAR_CLASS}>
        <Composer
          otherName={other}
          mode={status === "request_sent" ? "waiting" : status === "request_received" ? "accept" : "reply"}
          waitingNote={waitingNote(other)}
          onSend={send}
          returnTo={returnTo}
        />
      </div>
      {reportDialog}
      {liveRegion}
    </div>
  );

  function renderSafetyButtons({ block: withBlock }: { block: boolean }) {
    return (
      <div className="flex shrink-0 gap-2">
        <Button
          id="thread-report"
          variant="outline"
          size="sm"
          className={THREAD_ACTION_CLASS}
          onClick={() => {
            setReported(false);
            setReportOpen(true);
          }}
        >
          Report
        </Button>
        {withBlock && (
          <Button
            id="thread-block"
            variant="outline"
            size="sm"
            className={THREAD_ACTION_CLASS}
            aria-expanded={confirming === "block"}
            onClick={() => (confirming === "block" ? cancelConfirm() : openConfirm("block"))}
          >
            Block
          </Button>
        )}
      </div>
    );
  }

  function renderBlockConfirm(target: string) {
    return (
      <div role="group" aria-labelledby="block-confirm-text" className="flex flex-col gap-3 rounded-card border border-foreground bg-card p-4">
        <p id="block-confirm-text" className="text-sm font-semibold">
          Block {target}?
        </p>
        <p className="text-sm leading-5">
          {BLOCK_EFFECT} You also won&rsquo;t see each other on Who&rsquo;s Going lists. You can unblock them later.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="danger" size="lg" busy={actionBusy !== null} onClick={() => block(target)} className="w-full sm:w-auto">
            {actionBusy === "block" ? "Blocking…" : "Yes, block"}
          </Button>
          <Button
            id="thread-block-cancel"
            variant="outline"
            size="lg"
            busy={actionBusy !== null}
            onClick={cancelConfirm}
            className="w-full sm:w-auto"
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  function renderReported(target: string) {
    return (
      reported && (
        <div ref={reportedRef} tabIndex={-1} className="outline-offset-2">
          <Notice>
            Thanks. Your report has been sent and our team will review it. We won&rsquo;t tell {target}.
          </Notice>
        </div>
      )
    );
  }

  function renderRequestReceived(target: string) {
    return (
      <div className="flex flex-col gap-3 border-t border-surface-border pt-4">
        <p className="text-sm leading-5">
          <strong className="font-semibold">{target} wants to message you.</strong> Reply to accept. If you decline, they
          can&rsquo;t message you again and we won&rsquo;t tell them.
        </p>
        {confirming === "decline" ? (
          <div role="group" aria-labelledby="decline-confirm-text" className="flex flex-col gap-3">
            <p id="decline-confirm-text" className="text-sm font-semibold">
              Decline {target}&rsquo;s request?
            </p>
            {actionError && <ActionErrorNotice message={actionError} returnTo={returnTo} />}
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button variant="danger" size="lg" busy={actionBusy !== null} onClick={decline} className="w-full sm:w-auto">
                {actionBusy === "decline" ? "Declining…" : "Yes, decline"}
              </Button>
              <Button
                id="thread-decline-cancel"
                variant="outline"
                size="lg"
                busy={actionBusy !== null}
                onClick={cancelConfirm}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            id="thread-decline"
            variant="outline"
            size="lg"
            onClick={() => openConfirm("decline")}
            className="w-full sm:w-auto sm:self-start"
          >
            Decline
          </Button>
        )}
      </div>
    );
  }

  function renderOtherState(v: Exclude<View, { status: "ready" }>) {
    switch (v.status) {
      case "loading":
        return (
          <div aria-busy="true">
            <h1 className="sr-only">Conversation</h1>
            <LoadingState text="Loading the conversation…" />
          </div>
        );
      case "error":
        return (
          <div className="flex flex-col items-start gap-3">
            <h1 className="sr-only">Conversation</h1>
            <ActionErrorNotice message={v.message} returnTo={returnTo} />
            <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        );
      case "unavailable":
        return (
          <div>
            <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
              This conversation isn&rsquo;t available
            </h1>
            <p className="mt-3 max-w-md text-sm text-muted">
              This person can&rsquo;t be messaged any more, or the conversation was removed.
            </p>
          </div>
        );
      case "declined":
        return (
          <div className="flex flex-col items-start gap-4">
            <div className="w-full">
              <EmptyState title="Request declined" headingLevel={1} titleRef={headingRef}>
                We won&rsquo;t notify {v.name}, but they won&rsquo;t be able to message you again. The conversation is
                gone from your messages.
              </EmptyState>
            </div>
            {renderSafetyButtons({ block: true })}
            {confirming === "block" && <div className="w-full">{renderBlockConfirm(v.name)}</div>}
            {actionError && <ActionErrorNotice message={actionError} returnTo={returnTo} />}
            {renderReported(v.name)}
          </div>
        );
      case "blocked":
        return (
          <div className="flex flex-col items-start gap-4">
            <div className="w-full">
              {/* What blocking does was said in the confirm box a tap ago, and /messages/blocked says it too
                  (minimalism audit, messages #5). */}
              <EmptyState title={`You blocked ${v.name}`} headingLevel={1} titleRef={headingRef} />
            </div>
            {actionError && <ActionErrorNotice message={actionError} returnTo={returnTo} />}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                className={THREAD_ACTION_CLASS}
                busy={actionBusy !== null}
                onClick={() => unblock(v.blockId, v.name)}
              >
                {actionBusy === "unblock" ? "Unblocking…" : "Unblock"}
              </Button>
              {renderSafetyButtons({ block: false })}
            </div>
            {renderReported(v.name)}
            <Link href="/messages/blocked" className={`${tallInlineLinkClass} text-sm`}>
              Blocked members
            </Link>
          </div>
        );
    }
  }
}

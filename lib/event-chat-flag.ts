/**
 * Event chat (docs/architecture.md, "Event chat") is behind
 * NEXT_PUBLIC_EVENT_CHAT (.env.example): "1" turns it on. Anything else (the
 * default) and the API answers 503 `event_chat_off` to joining, reading,
 * sending and the host's switch, and the web hides every way in. Leaving a
 * chat, deleting your own messages, reports, blocks and every admin route
 * don't depend on it, so switching it off strands nothing and moderation
 * carries on.
 *
 * A literal `process.env.NEXT_PUBLIC_…` reference, read when called: Next
 * inlines it at build time (redeploy after changing it), and tests can stub it.
 */
export function eventChatEnabled(): boolean {
  return process.env.NEXT_PUBLIC_EVENT_CHAT === "1";
}

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type ApiClient } from "~/api/client";
import { getEventChat, isEventChatUnavailable } from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import type { EventChatState } from "~/shared";

export type ChatStateLoad =
  | { status: "loading" }
  | { status: "ready"; chat: EventChatState }
  /** 404: not an event with a chat for this account. 503: the server has no chat for now. Both hide it. */
  | { status: "not-found" }
  | { status: "unavailable" }
  | { status: "error"; message: string; busy: boolean };

export interface ChatState {
  state: ChatStateLoad;
  /** From nothing (Try again). */
  reload: () => void;
  /** Again, keeping what's shown (back on the screen, a send refused for a reason the state carries). */
  refresh: () => void;
  /** An answer that carries the state (a join): shown at once. */
  set: (chat: EventChatState) => void;
}

/**
 * GET /events/{id}/chat (docs/architecture.md, "Event chat"): the chat's switches, its phase and times, and this
 * account's place in it, for the entry rows and the chat screen. `eventId` null (signed out, demo mode, an event sold
 * elsewhere): nothing is asked and it stays loading. A refresh that fails keeps what's shown.
 */
export function useChatState(api: ApiClient | null, eventId: string | null): ChatState {
  const [state, setState] = useState<ChatStateLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState({ api, eventId });
  if (scope.api !== api || scope.eventId !== eventId) {
    setScope({ api, eventId });
    setState({ status: "loading" });
  }
  const shown = useRef(state);
  useEffect(() => {
    shown.current = state;
  }, [state]);
  useEffect(() => {
    if (!api || !eventId) return;
    const controller = new AbortController();
    getEventChat(api, eventId, controller.signal).then(
      (chat) => {
        if (!controller.signal.aborted) setState({ status: "ready", chat });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        if (shown.current.status === "ready" && !(error instanceof NotFoundError) && !isEventChatUnavailable(error)) return;
        if (error instanceof NotFoundError) setState({ status: "not-found" });
        else if (isEventChatUnavailable(error)) setState({ status: "unavailable" });
        else setState({ status: "error", message: loadErrorMessage(error), busy: error instanceof ApiError && error.status === 429 });
      },
    );
    return () => controller.abort();
  }, [api, eventId, attempt]);
  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback((chat: EventChatState) => setState({ status: "ready", chat }), []);
  return { state, reload, refresh, set };
}

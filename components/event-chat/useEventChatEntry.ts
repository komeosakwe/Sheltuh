"use client";

import { useEffect, useState } from "react";
import { isApiConfigured, type GetToken } from "@/lib/api/client";
import { getEventChat } from "@/lib/api/event-chat";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventChatState } from "@/lib/api/types";
import { chatFeatureOn } from "./shared";

/** An entry point's chat: shown only when they're in it or can join it now (or after making a profile). */
export interface ChatEntry {
  eventId: string;
  state: EventChatState;
}

/** Whether a way in shows for this state (docs/design/event-chat.md §5.1: hidden, not dead). */
export function entryShown(state: EventChatState): boolean {
  if (state.phase === "deleted" || state.phase === "not_open") return false;
  return state.me.member || state.me.canJoin || state.me.joinBlocked === "no_profile";
}

/**
 * The chat state behind a way in (the event page, the ticket page, My tickets): by the event's id, or by its slug
 * when that's all the page has (its public page gives the id). Null (nothing shown) in demo mode, with the web's
 * flag off, signed out, while loading, on any failure (503 when switched off on the server, 404 outside ticketing,
 * 403 an unverified email) and whenever they can neither read nor join it. A way in that isn't there can't be
 * broken, so a failure here isn't an error to show: the chat's own page says what's wrong.
 */
export function useEventChatEntry({
  eventId,
  slug,
  getToken,
}: {
  eventId?: string | null;
  slug?: string | null;
  getToken?: GetToken;
}): ChatEntry | null {
  const [entry, setEntry] = useState<{ key: string; entry: ChatEntry | null } | null>(null);
  const key = `${eventId ?? ""}|${slug ?? ""}`;
  const active = isApiConfigured && chatFeatureOn() && Boolean(getToken) && Boolean(eventId || slug);

  useEffect(() => {
    if (!active || !getToken) return;
    let cancelled = false;
    (async () => {
      const id = eventId ?? (slug ? (await getPublicEventBySlug(slug)).eventId : null);
      if (!id) return null;
      const state = await getEventChat(id, getToken);
      return entryShown(state) ? { eventId: id, state } : null;
    })().then(
      (found) => {
        if (!cancelled) setEntry({ key, entry: found });
      },
      () => {
        if (!cancelled) setEntry({ key, entry: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [active, eventId, slug, getToken, key]);

  return active && entry?.key === key ? entry.entry : null;
}

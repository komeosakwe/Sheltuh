"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { eventChatHref, chatFeatureOn, errorCode, isChatSwitchedOff } from "@/components/event-chat/shared";
import { OptionRow } from "@/components/dashboard/editor/manage/ManageParts";
import { MessageIcon } from "@/components/dashboard/ui/icons";
import Toggle from "@/components/dashboard/ui/Toggle";
import { ApiError, type GetToken } from "@/lib/api/client";
import { getEventChat, setEventChatSettings } from "@/lib/api/event-chat";
import { SUPPORT_EMAIL } from "@/lib/contact";

type Load = { status: "loading" } | { status: "hidden" } | { status: "error" } | { status: "ready"; enabled: boolean; locked: boolean };

const PAUSED = "Sheltüh paused this event’s chat.";

/** Why it couldn't change, in the page's words (a pause says so in the note instead). */
function failure(err: unknown): string | null {
  if (err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked") return null;
  if (err instanceof ApiError && err.status === 429) return "You’ve changed this a lot. Try again later.";
  return "Couldn’t change that. Try again.";
}

const linkClass = "body-s inline-flex min-h-11 items-center underline underline-offset-4 hover:decoration-2";

/**
 * "Event chat" on an event's manage page (docs/design/event-chat.md §5.3, the host's "Chat on"): the host's switch
 * for the event's group chat (PUT /events/{id}/chat/settings), saved at once, on screen first and back if refused.
 * The chat is off until the host turns it on (EVENT_CHAT_ON_BY_DEFAULT). Sheltüh pausing it (`locked`) leaves the
 * switch off and disabled, saying so. With it on, a link opens the chat. Absent when event chat is switched off
 * (the web's flag, or 503 from the API) and for events ticketed elsewhere (the page leaves the row out).
 */
export default function EventChatOption({ eventId, slug, getToken }: { eventId: string; slug: string; getToken: GetToken }) {
  const [load, setLoad] = useState<Load>({ status: chatFeatureOn() ? "loading" : "hidden" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** The last change failed: `message` is an error (in the danger colour, and announced). */
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!chatFeatureOn()) return;
    let cancelled = false;
    getEventChat(eventId, getToken).then(
      (state) => {
        if (!cancelled) setLoad({ status: "ready", enabled: state.enabled, locked: state.locked });
      },
      (err: unknown) => {
        if (cancelled) return;
        // Switched off on the server, or no chat for this event (not published, ticketed elsewhere): no row.
        setLoad(isChatSwitchedOff(err) || (err instanceof ApiError && err.status === 404) ? { status: "hidden" } : { status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eventId, getToken, attempt]);

  async function change(next: boolean) {
    if (busy || load.status !== "ready" || load.locked) return;
    setBusy(true);
    setMessage(null);
    setFailed(false);
    setLoad({ ...load, enabled: next });
    try {
      const settings = await setEventChatSettings(eventId, next, getToken);
      setLoad({ status: "ready", enabled: settings.enabled, locked: settings.locked });
      setMessage(settings.enabled ? "Chat is on for people with tickets." : "Chat is off.");
    } catch (err) {
      const locked = err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked";
      setLoad({ status: "ready", enabled: locked ? false : !next, locked: locked || load.locked });
      const said = failure(err);
      setMessage(said);
      setFailed(said !== null);
    } finally {
      setBusy(false);
    }
  }

  if (load.status === "hidden" || load.status === "loading") return null;
  const noteId = "option-event-chat-note";
  if (load.status === "error") {
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="body-s text-muted">Couldn&rsquo;t load the event chat setting.</p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="body-s inline-flex min-h-11 items-center underline underline-offset-4 hover:decoration-2"
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <OptionRow icon={<MessageIcon />} label="Event chat" labelId="option-event-chat">
        <Toggle
          checked={load.enabled}
          onCheckedChange={(next) => void change(next)}
          disabled={load.locked}
          aria-busy={busy || undefined}
          aria-labelledby="option-event-chat"
          aria-describedby={noteId}
        />
      </OptionRow>
      <p id={noteId} role="status" className={`body-s ${failed && !load.locked ? "text-danger" : "text-muted"}`}>
        {load.locked ? PAUSED : (message ?? "A group chat for people with tickets. It opens the day before the event.")}
      </p>
      {load.locked && (
        <a href={`mailto:${SUPPORT_EMAIL}`} className={`${linkClass} self-start`}>
          Contact support<span className="sr-only"> about this event&rsquo;s chat</span>
        </a>
      )}
      {load.enabled && !load.locked && (
        <Link href={eventChatHref(eventId, slug)} className={`${linkClass} self-start`}>
          Open the event chat
        </Link>
      )}
    </div>
  );
}

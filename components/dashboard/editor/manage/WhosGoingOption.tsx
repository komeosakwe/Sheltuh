"use client";

import { useState } from "react";
import { OptionRow } from "@/components/dashboard/editor/manage/ManageParts";
import { EyeIcon } from "@/components/dashboard/ui/icons";
import Toggle from "@/components/dashboard/ui/Toggle";
import type { GetToken } from "@/lib/api/client";
import { ApiError } from "@/lib/api/client";
import { setWhosGoing } from "@/lib/api/events";
import type { WhosGoingSetting } from "@/lib/api/types";

/** Why it couldn't change, in the page's words (the API's message where it has one). */
function failure(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409 && err.body?.code === "whos_going_locked") return "Sheltüh turned this off for this event. Contact support.";
    if (err.status === 409 && err.body?.code === "external") return "Who’s going is only for events ticketed on Sheltüh.";
    if (err.status >= 400 && err.status < 500 && err.message) return err.message;
  }
  return "Couldn’t change it. Try again.";
}

/**
 * "Show who's going" (Latte's FINAL frame 807:11475, "Option · Who's going": the eye, the name and the switch): whether
 * the event page shows the people going (Who's Going). It saves at once (PUT /events/{id}/whos-going), on screen first
 * and back if it's refused, saying why under the row. Sheltüh turning it off for an event (`locked`) leaves the switch
 * off and disabled, saying so. A change moves the event's version: `onSaved` passes the new one on, for the next save.
 * Not for an event ticketed elsewhere (the page leaves the row out).
 */
export default function WhosGoingOption({
  eventId,
  shown: savedShown,
  locked: savedLocked,
  getToken,
  onSaved,
  disabled = false,
}: {
  eventId: string;
  shown: boolean;
  locked: boolean;
  getToken: GetToken;
  onSaved: (setting: WhosGoingSetting) => void;
  /** Can't be changed just now (the page is saving). */
  disabled?: boolean;
}) {
  const [shown, setShown] = useState(savedShown && !savedLocked);
  const [locked, setLocked] = useState(savedLocked);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function change(next: boolean) {
    if (busy || locked || disabled) return;
    setBusy(true);
    setMessage(null);
    setShown(next);
    try {
      const setting = await setWhosGoing(eventId, next, getToken);
      setShown(setting.shown);
      setLocked(setting.locked);
      onSaved(setting);
      setMessage(setting.shown ? "Who’s going is shown on your event page." : "Who’s going is hidden from your event page.");
    } catch (err) {
      setShown(!next);
      if (err instanceof ApiError && err.status === 409 && err.body?.code === "whos_going_locked") {
        setLocked(true);
        setShown(false);
      }
      setMessage(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const noteId = "option-whos-going-note";
  return (
    <div className="flex flex-col gap-2">
      <OptionRow icon={<EyeIcon />} label="Show who’s going" labelId="option-whos-going">
        <Toggle
          checked={shown}
          onCheckedChange={(next) => void change(next)}
          disabled={locked || disabled}
          aria-busy={busy || undefined}
          aria-labelledby="option-whos-going"
          aria-describedby={locked || message ? noteId : undefined}
        />
      </OptionRow>
      <p id={noteId} role="status" className="body-s text-muted empty:sr-only">
        {locked ? "Sheltüh turned this off for this event. Contact support." : (message ?? "")}
      </p>
    </div>
  );
}

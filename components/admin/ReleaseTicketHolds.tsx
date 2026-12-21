"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { adminReleaseTicketHolds } from "@/lib/api/admin";
import type { GetToken } from "@/lib/api/client";
import { T, adminButtonClass } from "./admin-ui";
import { actionErrorText } from "./OrganiserItem";

/**
 * Release ticket holds… in a published event's Details (docs/architecture.md,
 * "General admission holds", "Anti-hoarding"): for tickets kept in checkouts
 * by many addresses ("OPS: ticket holds high" in the logs). Asks first, saying
 * what happens; then POST /admin/events/{id}/release-holds and says how many
 * were released. Nothing is cancelled or refunded, so there's no undo to
 * offer: checkouts started afterwards hold tickets again.
 */
export default function ReleaseTicketHolds({ eventId, title, getToken }: { eventId: string; title: string; getToken: GetToken }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const questionId = `release-holds-question-${eventId}`;
  const openId = `release-holds-${eventId}`;

  async function release() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const released = await adminReleaseTicketHolds(eventId, getToken);
      setDone(
        released.people === 0
          ? "Nothing was held: no tickets are in checkouts right now."
          : `Released ${released.people} ${released.people === 1 ? "ticket" : "tickets"} held in ${released.orders} ${
              released.orders === 1 ? "checkout" : "checkouts"
            }. They’re on sale again; those checkouts can still pay if the tickets are there.`,
      );
      setAsking(false);
      document.getElementById(openId)?.focus();
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t release the holds. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-surface-border pt-2" data-release-holds="">
      <div className="flex flex-wrap items-center gap-x-3">
        <span className={`${T.monoS} text-muted`}>Ticket holds</span>
        <Button
          id={openId}
          className={adminButtonClass("outline")}
          aria-label={`Release ticket holds: ${title}…`}
          aria-expanded={asking}
          onClick={() => {
            setAsking(!asking);
            setDone(null);
            setError(null);
          }}
        >
          Release ticket holds…
        </Button>
      </div>
      {asking && (
        <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
          <p id={questionId} className={T.bodySStrong}>
            Release every ticket held in a checkout for {title}? They go back on sale straight away. Nothing is cancelled or
            refunded: those checkouts stay open and get the tickets only if they pay before someone else does.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" className="min-h-12 border px-4 py-0 font-medium leading-[1.3] tracking-[-0.0075em]" busy={busy} onClick={release}>
              {busy ? "Releasing…" : "Yes, release them"}
            </Button>
            <Button className={adminButtonClass("outline")} busy={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {done && (
        <Notice role="status">
          {done}
        </Notice>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}

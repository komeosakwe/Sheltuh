"use client";

import { useEffect, useState } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { viewTicketOffer } from "@/lib/api/ticket-transfers";
import { firstName } from "@/lib/person-name";
import { keptOfferToken } from "@/lib/ticket-transfer-return";

type Known = { sender: string; event: string; email: string };

/**
 * Sign in's line on the way to accept a ticket (/login?next=/tickets/accept; Latte's 1201 "2 Sign in (from
 * Accept)"): "Alex sent you a ticket to Here & Now. Use s***@email.com — the address it was sent to." Read from the
 * offer this tab is holding (the Accept page keeps its link's token while its recipient signs in), with the same
 * read the Accept page makes signed out: nothing more is asked of the API. Until then, or if it can't be read, the
 * general line.
 */
export default function AcceptSignInIntro() {
  const [known, setKnown] = useState<Known | null>(null);
  useEffect(() => {
    const token = isApiConfigured ? keptOfferToken() : null;
    if (!token) return;
    let cancelled = false;
    viewTicketOffer(token).then(
      (offer) => {
        if (!cancelled && offer.status === "open") setKnown({ sender: firstName(offer.fromName), event: offer.eventTitle, email: offer.toMaskedEmail });
      },
      () => {
        // The general line stays: the Accept page says what's wrong once they're back there.
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <p aria-live="polite">
      {known
        ? `${known.sender} sent you a ticket to ${known.event}. Use ${known.email} — the address it was sent to.`
        : "Sign in or create an account, then accept the ticket to get your own QR code."}
    </p>
  );
}

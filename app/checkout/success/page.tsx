import type { Metadata } from "next";
import { Suspense } from "react";
import CheckoutConfirmation from "@/components/CheckoutConfirmation";
import DemoTicket from "@/components/tickets/DemoTicket";
import TicketPageFrame from "@/components/tickets/TicketPageFrame";
import { isApiConfigured } from "@/lib/api/client";

// Neutral: the page can also say a payment wasn't completed, or an order wasn't found.
// CheckoutConfirmation sets the title for each answer once it has one.
export const metadata: Metadata = { title: "Your order — Sheltüh" };

export default function CheckoutSuccessPage() {
  return (
    // Latte's My ticket frames: the account frame when signed in, else a white panel on the muted page; the ticket
    // and its details inside (360 + 48 + the rest, 960 at most).
    <TicketPageFrame>
      {isApiConfigured ? (
        <Suspense fallback={<p className="py-10 text-sm text-muted">Loading&hellip;</p>}>
          <CheckoutConfirmation />
        </Suspense>
      ) : (
        // The demo has no orders: a sample ticket instead.
        <DemoTicket />
      )}
    </TicketPageFrame>
  );
}

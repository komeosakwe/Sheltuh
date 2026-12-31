import type { Metadata, ResolvingMetadata } from "next";
import Link from "next/link";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { describeBookingFee } from "@/lib/fees";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/purchase-terms">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "Purchase Terms — Sheltüh", description: "Sheltüh’s Purchase Terms: what you’re agreeing to when you buy a ticket.", path: "/purchase-terms" }, parent);
}

export default function PurchaseTermsPage() {
  return (
    <ContentPage
      eyebrow="Legal"
      title="Purchase Terms"
      intro="What you’re agreeing to when you buy a ticket."
    >
      <ContentSection title="The price">
        <p>
          The total shown at checkout includes the ticket price and any booking fee. The booking fee
          is {describeBookingFee()}, and is paid by either the buyer or
          the organiser as shown on the event. Free tickets carry no fee. All prices are in
          Australian dollars.
        </p>
      </ContentSection>
      <ContentSection title="Your order">
        <p>
          Paid orders are processed by Stripe. Your tickets are emailed to the address you provide
          once payment is confirmed. Free tickets are issued immediately.
        </p>
      </ContentSection>
      <ContentSection title="Sold-out and unavailable tickets">
        <p>
          If tickets sell out, or an event is taken down, while your payment is being processed, your
          order won’t be fulfilled and you’ll be refunded in full.
        </p>
      </ContentSection>
      <ContentSection title="Refunds">
        <p>
          See <Link href="/refunds">Request a refund</Link>. Nothing here limits your rights under
          the Australian Consumer Law.
        </p>
      </ContentSection>
    </ContentPage>
  );
}

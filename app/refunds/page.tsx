import type { Metadata, ResolvingMetadata } from "next";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/refunds">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "Request a refund — Sheltüh", description: "How to ask for a refund on a Sheltüh ticket, each event’s refund policy, and your rights.", path: "/refunds" }, parent);
}

export default function RefundsPage() {
  return (
    // No intro: it only said what the title and "How to ask" say (minimalism audit, refunds #1).
    <ContentPage eyebrow="Fan support" title="Request a refund">
      <ContentSection title="How to ask">
        <p>
          Email <a href="mailto:support@sheltuh.com.au">support@sheltuh.com.au</a> with the event
          name, the email address you bought with, and what went wrong. We’ll reply as soon as we
          can.
        </p>
      </ContentSection>
      <ContentSection title="Each event’s refund policy">
        <p>
          Every event shows its own refund policy beside its tickets, and again before you pay:
          either no refunds for change of mind, or refunds for any reason up to a set number of
          days before the event. Events with tickets sold on another site follow that site’s terms.
        </p>
      </ContentSection>
      <ContentSection title="When you’re refunded">
        <p>Whatever the event’s policy:</p>
        <ul>
          <li>The event is cancelled.</li>
          <li>
            Your paid order couldn’t be fulfilled (for example, tickets sold out while you were
            paying) — this is refunded automatically.
          </li>
          <li>
            The event or your tickets are materially different from what was advertised, or another
            consumer guarantee under the Australian Consumer Law applies.
          </li>
        </ul>
      </ContentSection>
      <ContentSection title="Your rights">
        <p>
          Nothing on this page limits your rights under the Australian Consumer Law. Refunds are
          returned to the original payment method; the time it takes to appear depends on your bank.
        </p>
      </ContentSection>
    </ContentPage>
  );
}

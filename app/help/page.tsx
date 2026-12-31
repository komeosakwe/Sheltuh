import type { Metadata, ResolvingMetadata } from "next";
import Link from "next/link";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { DELETE_ACCOUNT_PATH, SUPPORT_EMAIL } from "@/lib/contact";
import { DOOR_APP_STORE_LINKS } from "@/lib/door-app";
import { describeBookingFee } from "@/lib/fees";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/help">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "Help & FAQs — Sheltüh", description: "Help with Sheltüh: buying tickets, finding your tickets, the booking fee, refunds, listing an event and reporting one.", path: "/help" }, parent);
}

export default function HelpPage() {
  return (
    <ContentPage
      eyebrow="Fan support"
      title="Help & FAQs"
    >
      <ContentSection title="How do I buy tickets?">
        <p>
          Open an event, pick your tickets and check out. Cards are handled by Stripe and never
          reach Sheltüh. Free tickets need no payment.
        </p>
      </ContentSection>
      {/* /login's "Find my tickets" (components/auth/LoginLinks.tsx) links here. */}
      <ContentSection id="where-are-my-tickets" title="Where are my tickets?">
        <p>
          They’re emailed to the address you used at checkout. Check spam, then email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with the event name.
        </p>
        <p>
          Signed in with that email (verified)? They’re also in <Link href="/tickets">My tickets</Link>.
        </p>
      </ContentSection>
      <ContentSection title="What is the booking fee?">
        <p>
          {describeBookingFee()}. Free tickets carry none. The total is shown before you check out.
        </p>
      </ContentSection>
      <ContentSection title="What if I need a refund?">
        <p>
          See <Link href="/refunds">Request a refund</Link>. Orders we can’t fulfil are refunded
          automatically.
        </p>
      </ContentSection>
      <ContentSection title="How do I list an event?">
        <p>
          See <Link href={ORGANISERS_HREF}>For organisers</Link> for how it works, then apply. Once
          approved, you can publish events. Paid tickets need a Stripe account for payouts.
        </p>
      </ContentSection>
      <ContentSection id="door-app" title="Sheltüh Door app">
        <p>
          Sheltüh Door is our phone app for checking tickets at your event&rsquo;s door. Scan each ticket&rsquo;s QR
          code, or type the code, and it tells you whether to let them in. Offline door keeps the line moving when
          the connection drops. It&rsquo;s for approved organisers, signed in with their Sheltüh account.
        </p>
        <p>
          Sign in on each door phone yourself, and don&rsquo;t share your password. There are no separate door
          logins yet, so anyone using a phone signed in to your account is signed in as you. When the
          night&rsquo;s done, let any offline let-ins sync, then sign out. Lost a phone? Sign out on the website,
          or reset your password: either ends every phone&rsquo;s session. What the app saved on a phone stays
          there, encrypted, until someone signs out in the app or another account signs in on it, or the app is
          deleted.
        </p>
        <p>
          <DoorAppLinks />
        </p>
        <p>
          Questions? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. To delete your account, see{" "}
          <Link href={DELETE_ACCOUNT_PATH}>Delete your account</Link>.
        </p>
      </ContentSection>
      <ContentSection title="How do I report an event?">
        <p>
          Use Report this event at the bottom of its page, or email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </ContentSection>
      <ContentSection title="Still stuck?">
        <p>
          Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </ContentSection>
    </ContentPage>
  );
}

/** Where to get the app: its store links once they're set (lib/door-app.ts), until then that it's coming. */
function DoorAppLinks() {
  const { appStore, googlePlay } = DOOR_APP_STORE_LINKS;
  if (!appStore && !googlePlay) return <>Coming soon to the App Store and Google Play.</>;
  return (
    <>
      Get it on{" "}
      {appStore && <a href={appStore}>the App Store</a>}
      {appStore && googlePlay && " and "}
      {googlePlay && <a href={googlePlay}>Google Play</a>}.
    </>
  );
}

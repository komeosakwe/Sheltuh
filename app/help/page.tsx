import type { Metadata } from "next";
import Link from "next/link";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { APP_STORE_LINKS } from "@/lib/door-app";
import { describeBookingFee } from "@/lib/fees";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";

export const metadata: Metadata = { title: "Help & FAQs — Sheltüh" };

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
          <a href="mailto:support@sheltuh.com.au">support@sheltuh.com.au</a> with the event name.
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
          <Link href="/organisers/apply">Apply as an organiser</Link>. Once approved, you can
          publish events. Paid tickets need a Stripe account for payouts.
        </p>
      </ContentSection>
      {/* Keep this true to mobile/src/door and mobile/README.md ("Accepted risks"). */}
      <ContentSection id="door-app" title="How do I check tickets at the door?">
        <p>
          Door check-in is in the Sheltüh app. <AppLinks />
        </p>
        <p>
          Once you have the app, open Me, then Door check-in, and pick your event. Scan each ticket&rsquo;s QR code,
          or type its code, and it tells you whether to let them in. Turn on Offline door to keep the line moving if
          the connection drops. It&rsquo;s for approved organisers, from 12 hours before an event starts until it ends.
        </p>
        <p>
          Sign in on each door phone yourself, and don&rsquo;t share your password. There are no separate door
          logins yet, so anyone using a phone signed in to your account is signed in as you. On a phone you share,
          sign in with your email and password, not Google. When the night&rsquo;s done, let any offline let-ins
          sync, then sign out in the app.
        </p>
        <p>
          Lost a phone? Sign out on the website, or reset your password: either signs out every phone. What Door
          check-in saved on it stays there, encrypted, until someone signs out in the app, another account opens
          Door check-in on it, or the app is deleted. See what it keeps in our{" "}
          <Link href="/privacy#door-app">privacy policy</Link>.
        </p>
      </ContentSection>
      <ContentSection title="How do I report an event?">
        <p>
          Use Report this event at the bottom of its page, or email{" "}
          <a href="mailto:support@sheltuh.com.au">support@sheltuh.com.au</a>.
        </p>
      </ContentSection>
      <ContentSection id="delete-account" title="How do I delete my account?">
        {accountDeletionEnabled() ? (
          <p>
            Go to <Link href="/account/delete">Delete your account</Link> (Settings, then Delete your account). If you
            have the Sheltüh app, you can also open Me, then the menu (⋯), Account and Delete account. It says
            what&rsquo;s deleted and what&rsquo;s kept before you confirm. Tickets you&rsquo;ve bought still work from
            your emails.
          </p>
        ) : (
          <p>
            Email <a href="mailto:support@sheltuh.com.au">support@sheltuh.com.au</a> from the address on your account.
            We&rsquo;ll confirm it&rsquo;s you, then delete it. <Link href="/account/delete">Delete your account</Link>{" "}
            says what&rsquo;s deleted and what&rsquo;s kept. Tickets you&rsquo;ve bought still work from your emails.
          </p>
        )}
      </ContentSection>
      <ContentSection title="Still stuck?">
        <p>
          Email <a href="mailto:support@sheltuh.com.au">support@sheltuh.com.au</a>.
        </p>
      </ContentSection>
    </ContentPage>
  );
}

/** Where to get the app: its store links once they're set (lib/door-app.ts), until then that it's coming. */
function AppLinks() {
  const { appStore, googlePlay } = APP_STORE_LINKS;
  if (!appStore && !googlePlay) return <>It’s coming soon to the App Store and Google Play.</>;
  return (
    <>
      Get it on {appStore && <a href={appStore}>the App Store</a>}
      {appStore && googlePlay && " or "}
      {googlePlay && <a href={googlePlay}>Google Play</a>}.
    </>
  );
}

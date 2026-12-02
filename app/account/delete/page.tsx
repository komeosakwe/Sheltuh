import type { Metadata } from "next";
import Link from "next/link";
import AccountDeletionRequest, { CONFIRM_DAYS } from "@/components/account/AccountDeletionRequest";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { DETAILS_VISIBLE_MONTHS } from "@/lib/buyer-details";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { CHECK_IN_LOG_MONTHS, RESOLVED_REPORT_YEARS, UNACCEPTED_TRANSFER_DAYS, USERNAME_HOLD_DAYS } from "@/lib/retention";

export const metadata: Metadata = {
  title: "Delete your account — Sheltüh",
  description: "How to delete your Sheltüh account, also used in the Sheltüh Door app, and what we keep.",
};

/**
 * /account/delete: the public account deletion page the App Store and Google Play's Data safety form point to
 * (docs/architecture.md, "Account deletion requests"). Outside the account area's frame on purpose: anyone can
 * read the steps signed out. Signed in, AccountDeletionRequest records a request; support deletes the account by
 * hand (docs/supabase-setup.md, "Account deletion requests"). Nothing is deleted automatically.
 *
 * What's deleted and kept is what the database does when support deletes the auth user:
 * - deleted (`on delete cascade` from auth.users): the Who's Going profile (and through it conversations and
 *   messages, 20261003000000_messages.sql), blocks, favourites, follows, "I'm going" taps, waitlist entries of
 *   the account, onboarding records;
 * - kept: orders (keyed by buyer_email, no account column: 20260925000000_init.sql; "financial records and are
 *   kept", 20261014000100_free_order_protection.sql), payout transfers (20261119000000_delayed_payouts.sql,
 *   `on delete restrict`), the check-in log with its account set to null (20261021000000_ticket_check_in.sql)
 *   until lib/retention.ts CHECK_IN_LOG_MONTHS after the event, reports' copies (RESOLVED_REPORT_YEARS; a profile
 *   report copies the display name, bio, Instagram and photo: 20261024000100_member_profiles.sql,
 *   20261102000100_social_hardening.sql; open reports are never purged), ticket transfers' typed and confirmed
 *   names and emails (20261203000000_ticket_transfers.sql: only the user ids are set to null; unaccepted offers
 *   purged UNACCEPTED_TRANSFER_DAYS after the event, accepted ones kept), the username, held USERNAME_HOLD_DAYS
 *   with no account (20261201000100_member_usernames.sql);
 * - outside the database: PostHog events linked to the user id (lib/analytics.ts identifyUser) and Supabase's
 *   auth.audit_log_entries; support deletes both (docs/supabase-setup.md, "Account deletion requests");
 * - an organiser's account can't be deleted while it owns an organiser profile (`owner_user_id … on delete
 *   restrict`, 20260925000000_init.sql), so support has to settle the organiser first.
 *
 * FOR LEGAL CONFIRMATION (not on the page): (1) how long orders and payout records are kept: no purge exists,
 * so the page says only "kept as financial records"; counsel to set a period (tax-record rules) and whether
 * they're then deleted or anonymised; (2) how long Supabase's database backups keep a deleted account (set by
 * the Supabase plan, not by this code); (3) a time frame for support to act on a request (none is promised
 * here; the runbook waits CONFIRM_DAYS after its confirmation email); (4) what happens to an organiser's public
 * profile and events when their account goes; (5) how long Supabase's own platform logs (outside our database)
 * keep sign-in activity.
 */
export default function DeleteAccountPage() {
  return (
    <ContentPage
      eyebrow="Your account"
      title="Delete your Sheltüh account"
      intro="One account signs you in to Sheltüh and to the Sheltüh Door app. Here’s how to delete it, and what happens to your information."
    >
      <ContentSection title="Ask us to delete it" id="request">
        <AccountDeletionRequest />
      </ContentSection>

      <ContentSection title="Steps" id="steps">
        <ol className="my-3 flex list-decimal flex-col gap-2 pl-6">
          <li>
            If you use the Sheltüh Door app, let any offline let-ins sync, then sign out of the app on each phone.
            Signing out deletes everything the app keeps on that phone.
          </li>
          <li>
            Sign in on this page with the account you want deleted: the one you use on sheltuh.com.au and in the
            Sheltüh Door app.
          </li>
          <li>Choose Delete my account, then Yes, delete my account.</li>
          <li>
            You&rsquo;ll see Request received, here and whenever you come back, with Cancel my request if you
            change your mind. We email the account&rsquo;s address to check it was you. If we don&rsquo;t hear
            otherwise within {CONFIRM_DAYS} days, we delete the account and email you when it&rsquo;s done.
          </li>
        </ol>
        <p>
          Can&rsquo;t sign in? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the
          account&rsquo;s email address and ask us to delete it. We reply to that address, and delete the account
          once you&rsquo;ve confirmed.
        </p>
      </ContentSection>

      <ContentSection title="What’s deleted" id="deleted">
        <ul>
          <li>Your sign-in: your email address, password, and anything Google or Apple shared when you signed in with them.</li>
          <li>
            Your Who&rsquo;s Going profile (display name, bio, Instagram and photo), the events you added yourself
            to, your conversations (for both of you) and the people you blocked. Copies kept in reports are listed
            below.
          </li>
          <li>Your saved events, the organisers you follow, and events you said you&rsquo;re going to.</li>
          <li>
            Your sign-in to the Sheltüh Door app stops working on every phone. What the app saved on a phone stays
            there, encrypted, until another account signs in on it or you delete the app, so sign out in the app
            first (step 1).
          </li>
          <li>The usage analytics linked to your account&rsquo;s random ID.</li>
        </ul>
      </ContentSection>

      <ContentSection title="What’s kept, and for how long" id="kept">
        <ul>
          <li>
            <strong>Orders and tickets.</strong> Orders are made with an email address, not an account, so they
            aren&rsquo;t deleted with your account. We keep them as financial records. Tickets for events still to
            come keep working, and stay in your email. Each event&rsquo;s organiser sees the name and email on your
            order for {DETAILS_VISIBLE_MONTHS} months after the event ends (see{" "}
            <Link href="/privacy#organiser-orders">What organisers see</Link>).
          </li>
          <li>
            <strong>Payments.</strong> Stripe handles card payments and keeps its own records of them, under its
            own privacy policy. We never see your card number.
          </li>
          <li>
            <strong>Check-ins.</strong> When a ticket is checked in at the door, the record of it stays with the
            event until {CHECK_IN_LOG_MONTHS} months after the event ends, then it&rsquo;s deleted. If you checked
            tickets in yourself, the record no longer says which account did it.
          </li>
          <li>
            <strong>Sent tickets.</strong> If you sent a ticket to someone, or accepted one, the names and email
            addresses on that transfer are kept with the order. Offers that weren&rsquo;t accepted are deleted{" "}
            {UNACCEPTED_TRANSFER_DAYS} days after the event ends. Ask us and we&rsquo;ll blank the names and
            address typed into a transfer, and stop showing yours to the organiser.
          </li>
          <li>
            <strong>Reports.</strong> A report keeps its copy of what was reported: messages, or a profile&rsquo;s
            display name, bio, Instagram username and photo. It&rsquo;s kept until the report is resolved, then for{" "}
            {RESOLVED_REPORT_YEARS} years.
          </li>
          <li>
            <strong>Your username.</strong> It&rsquo;s held for {USERNAME_HOLD_DAYS} days, linked to no account, so
            no one else can take it straight away.
          </li>
          <li>
            <strong>Sign-in log.</strong> Supabase, which runs our sign-in, logs sign-in activity, which can include
            your email address and IP address. We delete your entries from that log when we delete your account.
            Supabase&rsquo;s own platform logs keep them for a short time, set by Supabase.
          </li>
          <li>
            <strong>If you run events.</strong> Your organiser profile, your events, their orders and your payout
            records are business and financial records, and aren&rsquo;t deleted with your sign-in. Stripe keeps
            the records of your payout account. Our support team will talk to you about your events before deleting
            your account.
          </li>
          <li>
            <strong>Your request.</strong> We keep a record that the account was deleted, and when, without your
            details.
          </li>
        </ul>
        <p>
          More in our <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </ContentSection>
    </ContentPage>
  );
}

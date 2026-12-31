"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import SignOutFailed from "@/components/auth/SignOutFailed";
import { DashButton, DashButtonLink, dashButtonClass } from "@/components/dashboard/ui/DashButton";
import { DashField } from "@/components/dashboard/ui/DashField";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import OrganiserCoverField from "@/components/dashboard/OrganiserCoverField";
import OrganiserLogoField from "@/components/dashboard/OrganiserLogoField";
import OrganiserTagsField from "@/components/dashboard/OrganiserTagsField";
import PublicProfileForm from "@/components/dashboard/PublicProfileForm";
import PlanPointer from "@/components/pro/PlanPointer";
import PlanSettingsCard from "@/components/pro/PlanSettingsCard";
import SaleEmailsCard, { SALE_EMAILS_HASH } from "@/components/dashboard/SaleEmailsCard";
import type { OrganiserRecord } from "@/lib/api/types";
import { accountKey } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import { signInMethodsLabel } from "@/lib/auth/oauth";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { useKeptWhileSignedOut } from "@/lib/auth/useKeptWhileSignedOut";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { organiserProfilePath } from "@/lib/organiser-profile";
import { withNext } from "@/lib/safe-next-path";

/** Where signing in from here comes back to. */
const RETURN_TO = "/dashboard/profile";

/**
 * The organiser's Settings (the public profile editor among them): available once the organiser is
 * approved (the cover, logo and categories too: the API refuses them before
 * then). Never in the
 * demo, which has no accounts.
 */
export default function PublicProfilePanel() {
  const auth = useAuth();
  const { loading, organiser, error, refetch } = useOrganiser();
  // Signed in, with this account's organiser loaded, or failed to load.
  const settled = auth.status === "signed-in" && !loading;
  // The approved organiser the form was last shown for: kept while the session
  // has run out (or another account's is loading), so the form stays mounted
  // with the unsaved changes and its own recovery can sign in again in place.
  // Not after the person's own Sign out; keyed by account, so another account
  // never gets this one's form.
  const kept = useKeptWhileSignedOut(organiser?.status === "approved" && !error ? organiser : null, settled);
  const editing = !settled ? kept : undefined;

  if (!auth.configured) {
    return (
      <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
        Accounts aren&rsquo;t configured in this environment yet.
      </p>
    );
  }

  if (editing?.value) return <ProfileEditor key={editing.account} organiser={editing.value} />;

  if (auth.status === "loading" || loading) {
    return (
      <p role="status" className="text-sm text-muted">
        Loading&hellip;
      </p>
    );
  }

  if (auth.status === "signed-out") {
    return (
      <div className="rounded-card border border-foreground bg-card p-4">
        <p className="mb-3 text-foreground">Sign in to edit your organiser profile.</p>
        {/* From a sale email's "Turn off sale emails" link: back to the switch after signing in. (Only in the browser: the server renders "Loading".) */}
        <Link
          href={withNext("/login", window.location.hash === SALE_EMAILS_HASH ? `${RETURN_TO}${SALE_EMAILS_HASH}` : RETURN_TO)}
          className="btn btn-solid min-h-11"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger error-icon">
          {error}
        </p>
        <button type="button" onClick={() => refetch()} className="btn btn-outline min-h-11">
          Try again
        </button>
      </div>
    );
  }

  if (!organiser || organiser.status !== "approved") {
    return (
      <div className="rounded-card border border-foreground bg-card p-4">
        <p className="mb-3 text-foreground">
          Your public profile goes live once your organiser application is approved.
        </p>
        <Link href="/organisers/apply" className="btn btn-solid min-h-11">
          {organiser ? "View application" : "Apply as an organiser"}
        </Link>
        {organiser && <PlanPointer className="mt-4" />}
      </div>
    );
  }

  return <ProfileEditor key={accountKey(auth) ?? ""} organiser={organiser} />;
}

/** Settings' cards (Latte's Settings 434:7610): white, the 1px border/subtle edge, radius 16, 24px in, 16 between. */
const CARD_CLASS = "flex min-w-0 flex-col gap-4 rounded-card border border-surface-border bg-card p-6";
const LINK_CLASS = "underline underline-offset-4 hover:decoration-2";

/**
 * One component wherever it's shown from, so the forms are never remounted (losing edits). Latte's organiser Settings
 * (434:7610 at 1440, 492:17553 at 768, 492:17865 at 390): two columns of cards from 768px, stacked on phones. Left:
 * Organiser profile (Name, About, Save changes) and Team; right: Notifications, Sign-in and how to close the account.
 *
 * Built from what exists: Name is shown but can't be changed here (the API refuses a new name: support changes it),
 * and Team lists the one account an organiser has today, its owner. The frames' Handle field, the other team members
 * with Invite someone, have nothing behind them yet, so they aren't shown; Notifications has the one switch that does
 * (SaleEmailsCard). The cover,
 * logo, categories, website, social links and featured video (no Settings frame draws them) keep working in a
 * Public profile card under both columns (last on phones), in the same card style.
 */
function ProfileEditor({ organiser }: { organiser: OrganiserRecord }) {
  const profileHref = organiserProfilePath(organiser.organiserId, organiser.slug);

  return (
    <div data-organiser-settings="" className="grid gap-6 md:grid-cols-2 md:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <section className={CARD_CLASS} aria-labelledby="settings-profile-title">
          <h2 id="settings-profile-title" className="dash-h4 break-words">
            Organiser profile
          </h2>
          <DashField
            label="Name"
            value={organiser.displayName}
            readOnly
            hint={
              <>
                To change your name, contact email or event categories, email{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK_CLASS}>
                  {SUPPORT_EMAIL}
                </a>
                .
              </>
            }
          />
          <PublicProfileForm organiser={organiser} section="about" />
        </section>

        <section className={CARD_CLASS} aria-labelledby="settings-team-title">
          <h2 id="settings-team-title" className="dash-h4 break-words">
            Team
          </h2>
          <ul aria-labelledby="settings-team-title" className="flex flex-col gap-4">
            <li data-team-member="" className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 flex-col">
                <span className="dash-body-s font-medium break-words">{organiser.displayName}</span>
                <span className="dash-tag break-words text-muted">{organiser.contactEmail}</span>
              </span>
              <StatusPill tone="black">Owner</StatusPill>
            </li>
          </ul>
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <SaleEmailsCard className={CARD_CLASS} />
        <SignInCard />
        <PlanSettingsCard className={CARD_CLASS} />
        <p className="dash-tag text-muted">
          To close your organiser account, contact{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK_CLASS}>
            {SUPPORT_EMAIL}
          </a>
          . Upcoming events need to be cancelled or handed over first.
        </p>
      </div>

      <section className={`${CARD_CLASS} md:col-span-2`} aria-labelledby="settings-public-title">
        <h2 id="settings-public-title" className="dash-h4 break-words">
          Public profile
        </h2>
        <div className="flex flex-col items-start gap-4">
          <p className="dash-body-s text-muted">
            Changes go live straight away.
          </p>
          <DashButtonLink href={profileHref} variant="outline" className="pointer-coarse:min-h-11">
            View public profile
          </DashButtonLink>
        </div>
        <div className="grid gap-8 md:grid-cols-2 md:items-start">
          {/* In the public profile's order: cover, logo, categories, then the rest. */}
          <div className="flex min-w-0 flex-col gap-8">
            <OrganiserCoverField organiser={organiser} />
            <OrganiserLogoField organiser={organiser} />
            <OrganiserTagsField organiser={organiser} />
          </div>
          <div className="min-w-0">
            <PublicProfileForm organiser={organiser} section="links" />
          </div>
        </div>
      </section>
    </div>
  );
}

/** Sign-in: the account's email and how it signs in (text only), and Sign out, which signs out everywhere. */
function SignInCard() {
  const auth = useAuth();
  const router = useRouter();
  const signOut = useSignOutEverywhere(auth, () => router.push("/"));
  const methods = signInMethodsLabel(auth.providers);
  return (
    <section className={CARD_CLASS} aria-labelledby="settings-sign-in-title">
      <h2 id="settings-sign-in-title" className="dash-h4 break-words">
        Sign-in
      </h2>
      <p className="dash-body-s min-w-0 text-muted">
        <span>Signed in as </span>
        <span className="break-words">{auth.email}</span>
        {methods && (
          <>
            {" · "}
            <span data-sign-in-methods="">{methods}</span>
          </>
        )}
      </p>
      <DashButton variant="outline" onClick={signOut.signOut} busy={signOut.pending} className="min-h-11 self-start">
        {signOut.pending ? "Signing out…" : "Sign out"}
      </DashButton>
      {signOut.error && (
        <SignOutFailed
          error={signOut.error}
          onThisDeviceOnly={() => void signOut.signOutThisDevice()}
          actionClassName={dashButtonClass("outline", "min-h-11 self-start")}
        />
      )}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import DemoNotice from "@/components/DemoNotice";
import SignOutFailed from "@/components/auth/SignOutFailed";
import { Button, ButtonLink, buttonClass } from "@/components/ui/Button";
import { PROFILE_HREF } from "@/components/nav/useNavAccount";
import { EmptyState, Notice } from "@/components/ui/Section";
import { PROFILE_VS_ACCOUNT } from "@/lib/account-deletion";
import { useAuth } from "@/lib/auth/AuthContext";
import { signInMethodsLabel } from "@/lib/auth/oauth";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { useProfile } from "@/lib/auth/useProfile";
import { withNext } from "@/lib/safe-next-path";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { SETTINGS_COLUMN, settingsSectionClass } from "./account-heads";
import AccountLinks, { EVENTS_ROWS, type AccountEventsRow, type AccountLink } from "./AccountLinks";
import DeleteProfile from "./DeleteProfile";
import { linkClass } from "./ProfileCard";

const RETURN_TO = "/account";

/** The profile is edited in one place, /profile. */
const PROFILE_ROW: AccountLink = { href: PROFILE_HREF, label: "Your profile" };

/**
 * /account (Settings), as the owner's picture lays it out (Dec 2026): one flat column of sections, a
 * 1px line above each and no boxes. Your profile (a row: it's edited on /profile), Privacy (Blocked
 * members, how we handle your information, Delete your profile behind a disclosure), Sign-in (the email, then how it signs in; Sign out: the only
 * log-out on tablet and mobile), Events (Your events for organisers, else Organise events;
 * Organisers you follow), and Delete account last (a link to /account/delete, which says what happens first).
 */
export default function AccountContent() {
  const auth = useAuth();
  const router = useRouter();
  const { state, setProfile, reload } = useProfile();
  const organiser = useOrganiser();
  // How this account signs in (Apple's guidelines: show it), on its own line. Text only, no logos.
  const signInMethods = signInMethodsLabel(auth.providers, " · ");
  const [deleted, setDeleted] = useState(false);
  const deletedRef = useRef<HTMLDivElement>(null);
  // Deleting takes its own row away, so focus goes to the line that replaces it.
  useEffect(() => {
    if (deleted) deletedRef.current?.focus();
  }, [deleted]);

  // Signs out everywhere; if that fails they're still signed in, and it says so under the button.
  const signOut = useSignOutEverywhere(auth, () => router.push("/"));

  if (!auth.configured) return <DemoAccount />;
  if (auth.status === "loading") {
    return (
      <div className={SETTINGS_COLUMN}>
        <LoadingState text="Loading your account…" className={settingsSectionClass} />
      </div>
    );
  }
  if (auth.status === "signed-out") {
    return (
      <EmptyState
        title="Sign in to manage your account"
        action={
          <ButtonLink size="lg" href={withNext("/login", RETURN_TO)}>
            Sign in
          </ButtonLink>
        }
      />
    );
  }

  // Organisers (any application on file) get Your events. If their status
  // couldn't be loaded, the row stays: the dashboard explains itself. Anyone
  // else gets Organise events, the way to apply.
  const eventsRow: AccountEventsRow = organiser.loading
    ? null
    : organiser.organiser !== null || organiser.error !== null
      ? "events"
      : "apply";
  const profile = state.status === "ready" ? state.profile : null;

  return (
    <div className={SETTINGS_COLUMN}>
      <div className={settingsSectionClass}>
        <AccountLinks label="Profile" links={[PROFILE_ROW]} />
      </div>

      <section className={settingsSectionClass} aria-labelledby="privacy-title">
        <h2 id="privacy-title" className="heading-section">
          Privacy
        </h2>
        <AccountLinks
          label="Privacy"
          links={[
            { href: "/messages/blocked", label: "Blocked members", note: "People who can’t message you" },
            { href: "/privacy#whos-going", label: "How we handle your information", note: "Who’s Going, messages and your profile" },
          ]}
        />
        {profile && !deleted && (
          <DeleteProfile
            getToken={auth.getAccessToken}
            onDeleted={() => {
              setProfile(null);
              setDeleted(true);
            }}
          />
        )}
        {deleted && (
          <div ref={deletedRef} tabIndex={-1} className="mt-2 outline-offset-2">
            <Notice role="status">Profile deleted.</Notice>
          </div>
        )}
        {/* Without the profile there's no Delete your profile to show: say why. */}
        {state.status === "error" && (
          <div className="mt-2 flex flex-col items-start gap-3">
            <Notice tone="danger" role="alert">
              Couldn&rsquo;t load your profile.
            </Notice>
            <Button variant="outline" size="sm" className="min-h-11" onClick={reload}>
              Try again
            </Button>
          </div>
        )}
      </section>

      <section className={settingsSectionClass} aria-labelledby="sign-in-title">
        <h2 id="sign-in-title" className="heading-section">
          Sign-in
        </h2>
        <div className="flex min-w-0 flex-col">
          <p className="body-s wrap-anywhere">
            <span className="text-muted">Signed in as </span>
            <span>{auth.email}</span>
          </p>
          {signInMethods && (
            <p data-sign-in-methods="" className="text-xs leading-4 text-muted">
              {signInMethods}
            </p>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={signOut.signOut} busy={signOut.pending} className="mt-2 min-h-11 self-start">
          {signOut.pending ? "Signing out…" : "Sign out"}
        </Button>
        {signOut.error && (
          <SignOutFailed
            error={signOut.error}
            onThisDeviceOnly={() => void signOut.signOutThisDevice()}
            actionClassName={buttonClass("outline", "sm", "min-h-11 self-start")}
          />
        )}
      </section>

      {eventsRow && (
        <section className={settingsSectionClass} aria-labelledby="events-title">
          <h2 id="events-title" className="heading-section">
            Events
          </h2>
          <AccountLinks label="Events" links={[EVENTS_ROWS[eventsRow], { href: "/following", label: "Organisers you follow" }]} />
        </section>
      )}

      {/* Not red, and last: it opens a page that says what happens first (docs/design/account-deletion.md §5.3). */}
      <section className={settingsSectionClass} aria-labelledby="delete-account-title">
        <h2 id="delete-account-title" className="heading-section">
          Delete account
        </h2>
        <p className="body-s text-muted">{PROFILE_VS_ACCOUNT.account}</p>
        <Link href="/account/delete" className={`${linkClass} inline-flex min-h-11 items-center self-start`}>
          Delete your account
        </Link>
      </section>
    </div>
  );
}

function DemoAccount() {
  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-6">
      <DemoNotice>Accounts aren&rsquo;t available in this demo.</DemoNotice>
      <div className={settingsSectionClass}>
        <AccountLinks label="Profile" links={[PROFILE_ROW]} />
      </div>
    </div>
  );
}

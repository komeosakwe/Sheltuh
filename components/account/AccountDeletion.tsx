"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { sameAccount } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import { DELETE_HEAD } from "./account-heads";
import AccountPageHead from "./AccountPageHead";
import MemberDeletion from "./deletion/MemberDeletion";
import PublicDeletionExplainer from "./deletion/PublicDeletionExplainer";
import type { DeletionAccount } from "./deletion/deletion-ui";

/** One reading column, left-aligned in the panel, as /profile: head to content 32px. */
export function DeletionColumn({ children }: { children: ReactNode }) {
  return <div className="flex w-full max-w-2xl min-w-0 flex-col gap-8">{children}</div>;
}

/**
 * State E: deleted. Focus goes to the title on arrival. If another account is signed in here by now (another tab),
 * it says which account went and that this one is still signed in, rather than "signed you out".
 */
function Deleted({ account, live }: { account: DeletionAccount; live: DeletionAccount | null }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const other = live !== null && !sameAccount(live, account) ? live : null;
  return (
    <>
      <AccountPageHead title={other ? "That account is deleted" : "Your account is deleted"} titleRef={titleRef} />
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          {other ? (
            <p className="body-m">
              We&rsquo;ve deleted the Sheltüh account <span className="break-words">{account.email ?? ""}</span>. You&rsquo;re
              still signed in here as <span className="break-words">{other.email ?? "another account"}</span>, which
              hasn&rsquo;t changed.
            </p>
          ) : (
            <p className="body-m">We&rsquo;ve deleted your Sheltüh account and signed you out.</p>
          )}
          <p className="body-m">Tickets you&rsquo;ve bought still work. Use the QR codes in your emails.</p>
        </div>
        <div>
          <ButtonLink variant="solid" size="lg" href="/" className="w-full sm:w-auto">
            Back to Sheltüh
          </ButtonLink>
        </div>
      </div>
    </>
  );
}

/**
 * /account/delete (docs/design/account-deletion.md §5.2; plan §2.4): deleting your own account. Signed out, and
 * in the demo, a public explainer (it's also the Google Play deletion URL). Signed in, MemberDeletion for the
 * account the page was opened as: pinned, so that signing in as someone else meanwhile (another tab, or the wrong
 * Google account in "Sign in in a new tab") never turns the page into theirs, already confirmed. Only "Continue as
 * this account" moves it to them, and only the person's own sign-out lets it go. Once deleted, this device is
 * signed out of that account and the page says so, and keeps saying so.
 * `selfServe`: ACCOUNT_DELETION is on (lib/server/account-deletion-flag.ts). Off, the explainer sends people to
 * support; signed in, the API's 503 does (MemberDeletion).
 */
export default function AccountDeletion({ selfServe }: { selfServe: boolean }) {
  const auth = useAuth();
  const { signOutThisDevice } = auth;
  const live: DeletionAccount | null =
    auth.status === "signed-in" ? { userId: auth.userId, email: auth.email, providers: auth.providers } : null;
  const [pinned, setPinned] = useState<DeletionAccount | null>(null);
  const [repinned, setRepinned] = useState(false);
  const [deleted, setDeleted] = useState<DeletionAccount | null>(null);

  // Pin the first account seen; let go only on the person's own sign-out (React's "adjust state while rendering").
  if (deleted === null) {
    if (pinned === null && live !== null) setPinned(live);
    else if (pinned !== null && auth.status === "signed-out" && auth.signedOutBy === "user") setPinned(null);
  }
  const account = pinned ?? (deleted === null ? live : null);

  const onDeleted = useCallback(() => {
    if (account === null) return;
    setDeleted(account);
    // The account is gone, so its session is useless everywhere; this ends it here (never another account's
    // session, and never rejects: AuthContext). Offline, it's gone on the next load anyway (the refresh token no
    // longer exists).
    void signOutThisDevice(account.userId);
  }, [account, signOutThisDevice]);

  let content: ReactNode;
  if (deleted) content = <Deleted account={deleted} live={live} />;
  else if (!auth.configured) content = <PublicDeletionExplainer selfServe={selfServe} demo />;
  else if (account) {
    content = (
      <MemberDeletion
        key={account.userId ?? account.email ?? ""}
        account={account}
        live={live}
        liveStatus={auth.status}
        focusOnLoad={repinned}
        onRepin={() => {
          if (live === null) return;
          setPinned(live);
          setRepinned(true);
        }}
        onDeleted={onDeleted}
      />
    );
  } else if (auth.status === "loading") {
    content = (
      <>
        <AccountPageHead {...DELETE_HEAD} />
        <LoadingState text="Loading your account…" />
      </>
    );
  } else content = <PublicDeletionExplainer selfServe={selfServe} />;
  return <DeletionColumn>{content}</DeletionColumn>;
}

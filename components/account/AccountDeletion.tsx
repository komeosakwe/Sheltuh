"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { accountKey } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import { DELETE_HEAD } from "./account-heads";
import AccountPageHead from "./AccountPageHead";
import MemberDeletion from "./deletion/MemberDeletion";
import PublicDeletionExplainer from "./deletion/PublicDeletionExplainer";

/** One reading column, left-aligned in the panel, as /profile: head to content 32px. */
function Column({ children }: { children: ReactNode }) {
  return <div className="flex w-full max-w-2xl min-w-0 flex-col gap-8">{children}</div>;
}

/** State E: deleted and signed out. Focus goes to the title on arrival. */
function Deleted() {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  return (
    <>
      <AccountPageHead title="Your account is deleted" titleRef={titleRef} />
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <p className="body-m">We&rsquo;ve deleted your Sheltüh account and signed you out.</p>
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
 * in the demo, a public explainer (it's also the Google Play deletion URL); signed in, MemberDeletion, for that
 * account (a new one signing in here starts afresh). Once deleted, this device is signed out and the page says
 * so, and keeps saying so: the sign-out doesn't turn it back into the explainer.
 */
export default function AccountDeletion() {
  const auth = useAuth();
  const [deleted, setDeleted] = useState(false);

  let content: ReactNode;
  if (deleted) content = <Deleted />;
  else if (!auth.configured) content = <PublicDeletionExplainer demo />;
  else if (auth.status === "loading") {
    content = (
      <>
        <AccountPageHead {...DELETE_HEAD} />
        <LoadingState text="Loading your account…" />
      </>
    );
  } else if (auth.status === "signed-out") content = <PublicDeletionExplainer />;
  else {
    const userId = auth.userId;
    content = (
      <MemberDeletion
        key={accountKey(auth) ?? ""}
        userId={userId}
        email={auth.email}
        onDeleted={() => {
          setDeleted(true);
          // The account is gone, so its session is useless everywhere; this ends it here. Never rejects
          // (AuthContext), and offline it's gone on the next load anyway (the refresh token no longer exists).
          void auth.signOutThisDevice(userId);
        }}
      />
    );
  }
  return <Column>{content}</Column>;
}

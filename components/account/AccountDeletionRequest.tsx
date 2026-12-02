"use client";

import { useEffect, useRef, useState } from "react";
import DemoNotice from "@/components/DemoNotice";
import { Button, ButtonLink } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError } from "@/lib/api/client";
import { cancelMyAccountDeletion, getMyAccountDeletion, requestMyAccountDeletion } from "@/lib/api/me";
import type { AccountDeletionRequest as DeletionState } from "@/lib/api/types";
import { AccountMismatchError, SessionExpiredError, useAuth } from "@/lib/auth/AuthContext";
import { useAccountToken } from "@/lib/auth/useAccountToken";
import { DELETE_ACCOUNT_PATH } from "@/lib/contact";
import { withNext } from "@/lib/safe-next-path";

/**
 * How long support waits after its confirmation email before deleting, with no reply
 * (docs/supabase-setup.md, "Account deletion requests"). Change both together.
 */
export const CONFIRM_DAYS = 7;

const DATE = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Australia/Melbourne",
});

function errorMessage(err: unknown, fallback: string) {
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  // Another account signed in (another tab) before this page caught up: nothing was sent for either.
  if (err instanceof AccountMismatchError) return "You’re now signed in to a different account. Reload this page to continue.";
  if (err instanceof ApiError && err.status === 401) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) return err.message;
  return fallback;
}

type Load = { status: "loading" } | { status: "ready"; state: DeletionState } | { status: "error"; message: string };

/** What a look-up settled to, filed under the look-up it answers (the account and the attempt). */
type Settled = { lookup: string; load: Exclude<Load, { status: "loading" }> };

/**
 * /account/delete's request box (docs/architecture.md, "Account deletion
 * requests"). Signed out: how to sign in, coming back here. Signed in: the
 * account's open request, if it has one ("Request received", on every
 * revisit), or Delete my account, which asks to confirm inline first (focus
 * goes to the safe choice, Cancel; cancelling returns it to Delete my
 * account). A request only asks support: nothing is deleted straight away.
 */
export default function AccountDeletionRequest() {
  const auth = useAuth();
  const { configured, status } = auth;
  // Only ever the account this page shows: a request is never sent with another account's token.
  const getToken = useAccountToken(auth);
  const [attempt, setAttempt] = useState(0);
  // One key per account and attempt: an answer for an earlier one is never shown as this one's.
  const lookup = JSON.stringify([auth.userId ?? null, auth.email ?? null, attempt]);
  const [settled, setSettled] = useState<Settled | null>(null);
  const load: Load = settled?.lookup === lookup ? settled.load : { status: "loading" };
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const receivedRef = useRef<HTMLHeadingElement>(null);
  const withdrawnRef = useRef<HTMLParagraphElement>(null);
  // "Cancel my request": in flight, its failure, and done (said once, above Delete my account).
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  // Applied after the swap has rendered.
  const pendingFocus = useRef<"delete" | "cancel" | "received" | "withdrawn" | null>(null);

  useEffect(() => {
    if (!configured || status !== "signed-in") return;
    const controller = new AbortController();
    getMyAccountDeletion(getToken, controller.signal).then(
      (state) => setSettled({ lookup, load: { status: "ready", state } }),
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ lookup, load: { status: "error", message: errorMessage(err, "Couldn’t check your account. Try again.") } });
      },
    );
    return () => controller.abort();
  }, [configured, status, getToken, lookup]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    const element = { delete: deleteRef, cancel: cancelRef, received: receivedRef, withdrawn: withdrawnRef }[target].current;
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  if (!configured) return <DemoNotice>Accounts aren&rsquo;t available in this demo.</DemoNotice>;
  if (status === "loading") return <LoadingState text="Loading your account…" />;
  if (status === "signed-out") {
    return (
      <div className="flex flex-col items-start gap-4">
        <p>Sign in to the account you want deleted, and you&rsquo;ll come back here to ask.</p>
        <ButtonLink size="lg" href={withNext("/login", DELETE_ACCOUNT_PATH)}>
          Sign in
        </ButtonLink>
      </div>
    );
  }

  if (load.status === "loading") return <LoadingState text="Checking your account…" />;
  if (load.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <ActionErrorNotice message={load.message} returnTo={DELETE_ACCOUNT_PATH} />
        {load.message !== SESSION_EXPIRED_MESSAGE && (
          <Button variant="outline" size="lg" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  async function withdraw() {
    if (withdrawing) return;
    setWithdrawError(null);
    setWithdrawing(true);
    try {
      const state = await cancelMyAccountDeletion(getToken);
      pendingFocus.current = "withdrawn";
      setWithdrawn(true);
      setSettled({ lookup, load: { status: "ready", state } });
    } catch (err) {
      setWithdrawError(errorMessage(err, "Couldn’t cancel your request. Try again."));
    } finally {
      setWithdrawing(false);
    }
  }

  if (load.state.requested) {
    const when = load.state.requestedAt ? DATE.format(new Date(load.state.requestedAt)) : null;
    return (
      <div className="flex flex-col items-start gap-4">
        <div role="status" className="flex flex-col gap-3 border-l-2 border-foreground pl-4">
          <h3 ref={receivedRef} tabIndex={-1} className="font-heading text-xl leading-6 outline-none">
            Request received
          </h3>
          <p>
            {when ? <>You asked on {when} for </> : <>You asked for </>}
            the account <span className="break-words">{auth.email}</span> to be deleted. You don&rsquo;t need to
            ask again. Before we delete it, we&rsquo;ll email that address to check it was you. If we don&rsquo;t
            hear otherwise within {CONFIRM_DAYS} days, we delete it and email you when it&rsquo;s done. If you run
            events on Sheltüh, we&rsquo;ll talk to you about them first.
          </p>
        </div>
        {/* busy, not disabled: after a failure focus is still here to retry. */}
        <Button variant="outline" size="lg" busy={withdrawing} onClick={withdraw} className="w-full sm:w-auto">
          {withdrawing ? "Cancelling…" : "Cancel my request"}
        </Button>
        {withdrawError && <ActionErrorNotice message={withdrawError} returnTo={DELETE_ACCOUNT_PATH} />}
      </div>
    );
  }

  async function send() {
    if (sending) return;
    setSendError(null);
    setSending(true);
    try {
      const state = await requestMyAccountDeletion(getToken);
      pendingFocus.current = "received";
      setConfirming(false);
      setWithdrawn(false);
      setSettled({ lookup, load: { status: "ready", state } });
    } catch (err) {
      setSendError(errorMessage(err, "Couldn’t send your request. Try again."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-4">
      {withdrawn && (
        <p ref={withdrawnRef} tabIndex={-1} role="status" className="font-semibold outline-none">
          Your request is cancelled. Your account stays.
        </p>
      )}
      <p>
        Signed in as <span className="break-words font-semibold">{auth.email}</span>.
      </p>
      {confirming ? (
        <div role="group" aria-labelledby="delete-account-confirm" className="flex w-full flex-col gap-3">
          <p id="delete-account-confirm" className="font-semibold">
            Ask us to delete this account? Once it&rsquo;s deleted, it can&rsquo;t be brought back.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {/* busy, not disabled: after a failure focus is still here to retry. */}
            <Button variant="danger" size="lg" busy={sending} onClick={send} className="w-full sm:w-auto">
              {sending ? "Sending…" : "Yes, delete my account"}
            </Button>
            <Button
              ref={cancelRef}
              variant="outline"
              size="lg"
              busy={sending}
              onClick={() => {
                setConfirming(false);
                setSendError(null);
                pendingFocus.current = "delete";
              }}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={deleteRef}
          variant="danger"
          size="lg"
          onClick={() => {
            setConfirming(true);
            pendingFocus.current = "cancel";
          }}
          className="w-full sm:w-auto"
        >
          Delete my account
        </Button>
      )}
      {sendError && <ActionErrorNotice message={sendError} returnTo={DELETE_ACCOUNT_PATH} />}
    </div>
  );
}

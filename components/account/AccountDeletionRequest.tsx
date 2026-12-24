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

export const ACCOUNT_CHANGED_MESSAGE = "You’re now signed in to a different account. Reload this page to continue.";

function errorMessage(err: unknown, fallback: string) {
  // Before SessionExpiredError, which AccountMismatchError extends. Another account signed in (another tab) before
  // this page caught up: nothing was sent for either.
  if (err instanceof AccountMismatchError) return ACCOUNT_CHANGED_MESSAGE;
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && err.status === 401) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) return err.message;
  return fallback;
}

type Load = { status: "loading" } | { status: "ready"; state: DeletionState } | { status: "error"; message: string };

/** What a look-up settled to, filed under the look-up it answers (the account and the attempt). */
type Settled = { lookup: string; load: Exclude<Load, { status: "loading" }> };

/** The box's own state, for one account: another account starts from IDLE (nothing confirming, said or in flight). */
interface Ui {
  confirming: boolean;
  sending: boolean;
  sendError: string | null;
  withdrawing: boolean;
  withdrawError: string | null;
  /** "Your request is cancelled", said once above Delete my account. */
  withdrawn: boolean;
}

const IDLE: Ui = { confirming: false, sending: false, sendError: null, withdrawing: false, withdrawError: null, withdrawn: false };

type FocusTarget = "delete" | "cancel" | "received" | "withdrawn";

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
  // The account this page shows. Every change of account starts a new view (A, then B, then A again is a third
  // view), and the box's state starts clean with it: nothing confirming, said or in flight from before.
  const account = JSON.stringify([auth.userId ?? null, auth.email ?? null]);
  const [view, setView] = useState<{ account: string; id: number; ui: Ui }>({ account, id: 0, ui: IDLE });
  if (view.account !== account) setView({ account, id: view.id + 1, ui: IDLE });
  const viewId = view.account === account ? view.id : view.id + 1;
  const ui = view.account === account ? view.ui : IDLE;
  // One key per view and attempt: an answer, a message or a focus move for an earlier one is never shown as this
  // one's, even when the same account is back.
  const lookup = JSON.stringify([account, viewId, attempt]);
  const [settled, setSettled] = useState<Settled | null>(null);
  const load: Load = settled?.lookup === lookup ? settled.load : { status: "loading" };
  /** Changes view `forView`'s state only: a change for a view since replaced is dropped. */
  const patchFor = (forView: number) => (change: Partial<Ui>) =>
    setView((current) => (current.id === forView ? { ...current, ui: { ...current.ui, ...change } } : current));
  const patch = patchFor(viewId);
  // The account and look-up shown at the latest render, for answers that arrive after a switch or a fresh look-up.
  const currentAccount = useRef(account);
  const currentLookup = useRef(lookup);
  useEffect(() => {
    currentAccount.current = account;
    currentLookup.current = lookup;
  });
  /**
   * A send or cancel for an earlier view or look-up of `forAccount` has finished. When that account is shown, its
   * change may have landed after the look-up on screen, so look again: a look-up started now reads after it, and
   * any older look-up is ignored (its key is stale). The answer itself isn't shown, as a newer action may have
   * landed since, and neither is its notice or focus move.
   */
  const refreshFor = (forAccount: string) => {
    if (currentAccount.current === forAccount) setAttempt((n) => n + 1);
  };
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const receivedRef = useRef<HTMLHeadingElement>(null);
  const withdrawnRef = useRef<HTMLParagraphElement>(null);
  // Applied after the swap has rendered, and only for the view it was asked for.
  const pendingFocus = useRef<{ view: number; target: FocusTarget } | null>(null);
  const focusNext = (target: FocusTarget) => {
    pendingFocus.current = { view: viewId, target };
  };

  useEffect(() => {
    if (!configured || status !== "signed-in") return;
    const controller = new AbortController();
    getMyAccountDeletion(getToken, controller.signal).then(
      (state) => {
        // A superseded look-up (another account, or a fresh look) can still answer: it isn't this one's.
        if (controller.signal.aborted) return;
        setSettled({ lookup, load: { status: "ready", state } });
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ lookup, load: { status: "error", message: errorMessage(err, "Couldn’t check your account. Try again.") } });
      },
    );
    return () => controller.abort();
  }, [configured, status, getToken, lookup]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    if (pending.view !== viewId) {
      pendingFocus.current = null;
      return;
    }
    const element = { delete: deleteRef, cancel: cancelRef, received: receivedRef, withdrawn: withdrawnRef }[pending.target]
      .current;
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
    if (ui.withdrawing) return;
    const asked = lookup;
    const askedFor = account;
    const update = patchFor(viewId);
    update({ withdrawError: null, withdrawing: true });
    try {
      const state = await cancelMyAccountDeletion(getToken);
      // Another view (or a fresh look-up) since: no notice or focus for it. A replaced view's update is dropped.
      if (currentLookup.current !== asked) {
        update({ withdrawing: false });
        return refreshFor(askedFor);
      }
      focusNext("withdrawn");
      update({ withdrawing: false, withdrawn: true });
      setSettled({ lookup: asked, load: { status: "ready", state } });
    } catch (err) {
      if (currentLookup.current !== asked) {
        update({ withdrawing: false });
        return refreshFor(askedFor);
      }
      update({ withdrawing: false, withdrawError: errorMessage(err, "Couldn’t cancel your request. Try again.") });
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
        <Button variant="outline" size="lg" busy={ui.withdrawing} onClick={withdraw} className="w-full sm:w-auto">
          {ui.withdrawing ? "Cancelling…" : "Cancel my request"}
        </Button>
        {ui.withdrawError && <ActionErrorNotice message={ui.withdrawError} returnTo={DELETE_ACCOUNT_PATH} />}
      </div>
    );
  }

  async function send() {
    if (ui.sending) return;
    const asked = lookup;
    const askedFor = account;
    const update = patchFor(viewId);
    update({ sendError: null, sending: true });
    try {
      const state = await requestMyAccountDeletion(getToken);
      // Another view (or a fresh look-up) since: no notice or focus for it. A replaced view's update is dropped.
      if (currentLookup.current !== asked) {
        update({ sending: false });
        return refreshFor(askedFor);
      }
      // No open request came back (it was closed in between): nothing to show as received, so the confirm step
      // stays, focus stays on its button, and an alert says to send it again.
      if (!state.requested) {
        update({ sending: false, sendError: "Your request wasn’t recorded. Try again." });
        return;
      }
      focusNext("received");
      update({ sending: false, confirming: false, withdrawn: false });
      setSettled({ lookup: asked, load: { status: "ready", state } });
    } catch (err) {
      if (currentLookup.current !== asked) {
        update({ sending: false });
        return refreshFor(askedFor);
      }
      update({ sending: false, sendError: errorMessage(err, "Couldn’t send your request. Try again.") });
    }
  }

  return (
    <div className="flex flex-col items-start gap-4">
      {ui.withdrawn && (
        <p ref={withdrawnRef} tabIndex={-1} role="status" className="font-semibold outline-none">
          Your request is cancelled. Your account stays.
        </p>
      )}
      <p>
        Signed in as <span className="break-words font-semibold">{auth.email}</span>.
      </p>
      {ui.confirming ? (
        <div role="group" aria-labelledby="delete-account-confirm" className="flex w-full flex-col gap-3">
          <p id="delete-account-confirm" className="font-semibold">
            Ask us to delete this account? Once it&rsquo;s deleted, it can&rsquo;t be brought back.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {/* busy, not disabled: after a failure focus is still here to retry. */}
            <Button variant="danger" size="lg" busy={ui.sending} onClick={send} className="w-full sm:w-auto">
              {ui.sending ? "Sending…" : "Yes, delete my account"}
            </Button>
            <Button
              ref={cancelRef}
              variant="outline"
              size="lg"
              busy={ui.sending}
              onClick={() => {
                patch({ confirming: false, sendError: null });
                focusNext("delete");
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
            patch({ confirming: true });
            focusNext("cancel");
          }}
          className="w-full sm:w-auto"
        >
          Delete my account
        </Button>
      )}
      {ui.sendError && <ActionErrorNotice message={ui.sendError} returnTo={DELETE_ACCOUNT_PATH} />}
    </div>
  );
}

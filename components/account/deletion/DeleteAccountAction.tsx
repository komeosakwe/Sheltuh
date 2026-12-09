"use client";

import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import { Button } from "@/components/ui/Button";
import { RECENT_SIGN_IN_MINUTES } from "@/lib/account-deletion";
import { ApiError, type GetToken } from "@/lib/api/client";
import { deleteAccount } from "@/lib/api/me";
import type { AccountRef } from "@/lib/auth/account";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { withNext } from "@/lib/safe-next-path";
import { linkClass } from "../ProfileCard";
import { AlertIcon, apiErrorCode, DeletionSection, ErrorLine, useFocusById } from "./deletion-ui";
import { DELETE_ACCOUNT_PATH } from "./PublicDeletionExplainer";

/** The action section's h2 ("Confirm it's you" or "Delete your account"): focus goes there after a 403. */
export const ACTION_TITLE_ID = "deletion-action-title";
/** Delete account (State D2): focus goes there once confirmed, and back from Cancel. */
export const DELETE_BUTTON_ID = "delete-account";
const CANCEL_ID = "delete-account-cancel";
const QUESTION_ID = "delete-account-question";
const CONSEQUENCE_ID = "delete-account-consequence";
const ERROR_ID = "delete-account-error";
const STALE_ID = "delete-account-stale";

/** What a refused DELETE /api/me (lib/api/types.ts DeleteAccountErrorCode) sends the page to; the rest are said here. */
export type DeleteOutcome = "signed-out" | "stale" | "host" | "admin";

export const DELETE_ERRORS = {
  tooMany: "Too many tries. Wait an hour, then try again.",
  busy: "Your account was busy with something else, so nothing was deleted. Try again in a few seconds.",
  failed: "Couldn’t delete your account. Nothing was deleted. Try again.",
  unreachable:
    "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then try again.",
} as const;

/**
 * Where a failed DELETE /api/me leads: to another state of the page (`outcome`), or a line here (`message`). The
 * 429 has no Retry-After to read (lib/api/client.ts doesn't pass headers on, and the allowance is a whole hour
 * from its first try anyway), so it says the hour.
 */
function deleteFailure(err: unknown): { outcome: DeleteOutcome } | { message: string } {
  // No session here, or another account's by now (signed in in another tab): sign in again as this one.
  if (err instanceof SessionExpiredError) return { outcome: "signed-out" };
  if (!(err instanceof ApiError)) return { message: DELETE_ERRORS.failed };
  const code = apiErrorCode(err);
  if (err.status === 0) return { message: DELETE_ERRORS.unreachable };
  if (err.status === 401) return { outcome: "signed-out" };
  if (err.status === 403 && code === "recent_sign_in_required") return { outcome: "stale" };
  if (err.status === 409 && code === "host_account") return { outcome: "host" };
  if (err.status === 409 && code === "admin_account") return { outcome: "admin" };
  if (err.status === 429) return { message: DELETE_ERRORS.tooMany };
  if (err.status === 503 && code === "try_again") return { message: DELETE_ERRORS.busy };
  return { message: DELETE_ERRORS.failed };
}

/**
 * The delete page's action, in delete mode (docs/design/account-deletion.md §5.2, States D1–D3), one step at a
 * time: "Confirm it's you" (InlineReauth, locked to this account: a password, or Google or Apple in a new tab)
 * when this session didn't sign in within RECENT_SIGN_IN_MINUTES or the server said so (`needsReauth`); then
 * Delete account; then an inline confirm (focus on Cancel; Cancel or Escape go back) whose "Yes, delete my
 * account" sends DELETE /api/me. A 204 is `onDeleted`; a refusal that changes the page is `onOutcome`; anything
 * else is said under the buttons, focus staying on "Yes, delete my account" to try again.
 */
export default function DeleteAccountAction({
  account,
  needsReauth,
  stale,
  reauthKey,
  getToken,
  onReauthed,
  onDeleted,
  onOutcome,
  announce,
}: {
  account: AccountRef;
  needsReauth: boolean;
  /** The server said the sign-in is too old (a 403): said above "Confirm it's you". */
  stale: boolean;
  /** Changes for a fresh sign-in form (InlineReauth calls onSignedIn once per mount). */
  reauthKey: number;
  getToken: GetToken;
  onReauthed: () => void;
  onDeleted: () => void;
  onOutcome: (outcome: DeleteOutcome) => void;
  announce: (text: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focusById = useFocusById();
  const email = account.email ?? "this account";

  if (needsReauth) {
    return (
      <DeletionSection id={ACTION_TITLE_ID} title="Confirm it’s you" focusable describedBy={stale ? STALE_ID : undefined}>
        {stale && (
          <ErrorLine id={STALE_ID} alert={false}>
            It&rsquo;s been more than {RECENT_SIGN_IN_MINUTES} minutes since you confirmed. Sign in again to continue.
          </ErrorLine>
        )}
        <p className="body-m">
          Sign in again to delete your account. You&rsquo;ll then have {RECENT_SIGN_IN_MINUTES} minutes.
        </p>
        <InlineReauth
          key={reauthKey}
          expectedAccount={account}
          differentAccountText={`You’re signed in as a different account. Sign in as ${email} to delete this account.`}
          onSignedIn={onReauthed}
        />
        <p className="body-s">
          <Link href={withNext("/forgot-password", DELETE_ACCOUNT_PATH)} className={`${linkClass} inline-flex min-h-11 items-center`}>
            Forgot your password?
          </Link>
        </p>
      </DeletionSection>
    );
  }

  function cancel() {
    if (deleting) return;
    setConfirming(false);
    setError(null);
    focusById(DELETE_BUTTON_ID);
  }

  function handleGroupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cancel();
  }

  async function confirmDelete() {
    if (deleting) return;
    setError(null);
    setDeleting(true);
    announce("Deleting your account…");
    try {
      await deleteAccount(getToken);
    } catch (err) {
      setDeleting(false);
      announce("");
      const failure = deleteFailure(err);
      if ("outcome" in failure) {
        setConfirming(false);
        onOutcome(failure.outcome);
      } else {
        setError(failure.message);
      }
      return;
    }
    onDeleted();
  }

  return (
    <DeletionSection id={ACTION_TITLE_ID} title="Delete your account" focusable>
      <p className="body-m">This can&rsquo;t be undone. You&rsquo;ll be signed out on every device.</p>
      {confirming ? (
        <div
          role="group"
          aria-labelledby={QUESTION_ID}
          aria-describedby={CONSEQUENCE_ID}
          onKeyDown={handleGroupKeyDown}
          className="flex flex-col gap-3"
        >
          <p id={QUESTION_ID} className="body-m flex items-start gap-2 font-semibold">
            <AlertIcon className="text-danger" />
            <span>Delete your Sheltüh account?</span>
          </p>
          <p id={CONSEQUENCE_ID} className="body-s">
            Signed in as <span className="break-words">{email}</span>. This can&rsquo;t be undone.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {/* busy, not disabled: after a failure focus is still here to try again. */}
            <Button
              variant="danger"
              size="lg"
              busy={deleting}
              onClick={confirmDelete}
              aria-describedby={error ? `${CONSEQUENCE_ID} ${ERROR_ID}` : undefined}
              className="w-full sm:w-auto"
            >
              {deleting ? "Deleting…" : "Yes, delete my account"}
            </Button>
            <Button id={CANCEL_ID} variant="outline" size="lg" busy={deleting} onClick={cancel} className="w-full sm:w-auto">
              Cancel
            </Button>
          </div>
          {error && <ErrorLine id={ERROR_ID}>{error}</ErrorLine>}
        </div>
      ) : (
        <div>
          <Button
            id={DELETE_BUTTON_ID}
            variant="danger"
            size="lg"
            onClick={() => {
              setConfirming(true);
              focusById(CANCEL_ID);
            }}
            className="w-full sm:w-auto"
          >
            Delete account
          </Button>
        </div>
      )}
    </DeletionSection>
  );
}

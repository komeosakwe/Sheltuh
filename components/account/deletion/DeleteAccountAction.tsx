"use client";

import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import { Button } from "@/components/ui/Button";
import { RECENT_SIGN_IN_MINUTES } from "@/lib/account-deletion";
import { ApiError, type GetToken } from "@/lib/api/client";
import { apiErrorCode } from "@/lib/api/error-code";
import { deleteAccount } from "@/lib/api/me";
import { accountStatusForToken } from "@/lib/auth/account-status";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { withNext } from "@/lib/safe-next-path";
import { linkClass } from "../ProfileCard";
import { AlertIcon, DeletionSection, ErrorLine, useFocusById, type DeletionAccount } from "./deletion-ui";
import { DELETE_ACCOUNT_PATH } from "./PublicDeletionExplainer";

/** The action section's h2 ("Confirm it's you" or "Ready to delete"): focus goes there after a 403. */
export const ACTION_TITLE_ID = "deletion-action-title";
/** Delete account (State D2): focus goes there once confirmed, and back from Cancel. */
export const DELETE_BUTTON_ID = "delete-account";
const CANCEL_ID = "delete-account-cancel";
const QUESTION_ID = "delete-account-question";
const CONSEQUENCE_ID = "delete-account-consequence";
const ERROR_ID = "delete-account-error";
const STALE_ID = "delete-account-stale";

/** What a refused DELETE /api/me (lib/api/types.ts DeleteAccountErrorCode) sends the page to; the rest are said here. */
export type DeleteOutcome = "signed-out" | "stale" | "host" | "admin" | "support";

export const DELETE_ERRORS = {
  tooMany: "Too many tries. Wait an hour, then try again.",
  busy: "Your account was busy with something else, so nothing was deleted. Try again in a few seconds.",
  failed: "Couldn’t delete your account. Nothing was deleted. Try again.",
  unreachable:
    "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then try again.",
  /** A 401 whose account couldn't be checked (lib/auth/account-status.ts `unknown`): followed by the support email. */
  cantTell:
    "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then reload this page, or email",
  /** A 5xx, or an answer that couldn't be read: the deletion may have gone through. Followed by the support email. */
  unsure: "Something went wrong, so we can’t tell whether your account was deleted. Reload this page to check, or email",
  /** 503 `account_deletion_unavailable`: this server can't delete accounts yet. Followed by the support email. */
  unavailable: "You can’t delete your account here yet, so nothing was deleted. To have it deleted, email",
} as const;

/** A line under the buttons; `support`: it ends with the support email ("… or email support@…."). */
interface ErrorText {
  text: string;
  support?: boolean;
}

type Failure = { outcome: DeleteOutcome } | { error: ErrorText };

/**
 * Where a failed DELETE /api/me leads: to another state of the page (`outcome`), a line here (`error`), or a check
 * of whether the account is in fact gone (`check`), since its deletion may have gone through: a 401 (on a try whose
 * answer never arrived), no answer or a 5xx (on this one). `exists` and `unknown` are what to say when the check
 * doesn't find it gone. "Nothing was deleted" is said only for a refusal that means it. The 429 has no Retry-After to read (lib/api/client.ts doesn't pass headers on, and the
 * allowance is a whole hour from its first try anyway), so it says the hour.
 */
function deleteFailure(err: unknown): Failure | { check: { exists: Failure; unknown: Failure } } {
  // No session here, or another account's by now (signed in in another tab): nothing was sent.
  if (err instanceof SessionExpiredError) return { outcome: "signed-out" };
  const either = (error: ErrorText) => ({ check: { exists: { error }, unknown: { error } } });
  if (!(err instanceof ApiError)) return either({ text: DELETE_ERRORS.unsure, support: true });
  const code = apiErrorCode(err);
  if (err.status === 0) return either({ text: DELETE_ERRORS.unreachable });
  if (err.status === 401) {
    return { check: { exists: { outcome: "signed-out" }, unknown: { error: { text: DELETE_ERRORS.cantTell, support: true } } } };
  }
  if (err.status === 403 && code === "recent_sign_in_required") return { outcome: "stale" };
  if (err.status === 409 && code === "host_account") return { outcome: "host" };
  if (err.status === 409 && code === "admin_account") return { outcome: "admin" };
  if (err.status === 409 && code === "needs_support") return { outcome: "support" };
  if (err.status === 429) return { error: { text: DELETE_ERRORS.tooMany } };
  if (err.status === 503 && code === "try_again") return { error: { text: DELETE_ERRORS.busy } };
  if (err.status === 503 && code === "account_deletion_unavailable") return { error: { text: DELETE_ERRORS.unavailable, support: true } };
  if (err.status >= 500) return either({ text: DELETE_ERRORS.unsure, support: true });
  return { error: { text: DELETE_ERRORS.failed } };
}

/**
 * "Confirm it's you" (State D1, and the page's other sign-in-again sections): InlineReauth locked to the page's
 * account. An account without a password (`socialNames`: Google or Apple only) is told to use them, sees "Sign in
 * in a new tab" first and no "Forgot your password?".
 */
export function ReauthBody({
  account,
  intro,
  socialNames,
  reauthKey,
  onSignedIn,
}: {
  account: DeletionAccount;
  /** The line before the form, for a password account; a social-only one is told which provider to use instead. */
  intro: string;
  socialNames: string | null;
  reauthKey: number;
  onSignedIn: () => void;
}) {
  const email = account.email ?? "this account";
  return (
    <>
      <p className="body-m">
        {socialNames
          ? `Sign in again with ${socialNames} to delete your account. You’ll then have ${RECENT_SIGN_IN_MINUTES} minutes.`
          : intro}
      </p>
      <InlineReauth
        key={reauthKey}
        expectedAccount={account}
        differentAccountText={`You’re signed in as a different account. Sign in as ${email} to delete this account.`}
        socialFirst={socialNames !== null}
        onSignedIn={onSignedIn}
      />
      {socialNames === null && (
        <p className="body-s">
          <Link
            href={withNext("/forgot-password", DELETE_ACCOUNT_PATH)}
            className={`${linkClass} inline-flex min-h-11 items-center`}
          >
            Forgot your password?
          </Link>
        </p>
      )}
    </>
  );
}

/**
 * The delete page's action, in delete mode (docs/design/account-deletion.md §5.2, States D1–D3), one step at a
 * time: "Confirm it's you" (ReauthBody) when this session didn't sign in within RECENT_SIGN_IN_MINUTES or the
 * server said so (`needsReauth`); then Delete account; then an inline confirm (focus on Cancel; Cancel or Escape go
 * back) whose "Yes, delete my account" sends DELETE /api/me. A 204 is `onDeleted`; so is a 401, a 5xx or
 * no answer for an account Supabase Auth says no longer exists (lib/auth/account-status.ts, asked with the token that
 * was sent); any other 401 or a refusal that changes the page is `onOutcome`; anything else is said under the buttons, focus staying on
 * "Yes, delete my account" to try again.
 */
export default function DeleteAccountAction({
  account,
  socialNames,
  needsReauth,
  stale,
  reauthKey,
  getToken,
  onReauthed,
  onDeleted,
  onOutcome,
  announce,
}: {
  account: DeletionAccount;
  socialNames: string | null;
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
  const [error, setError] = useState<ErrorText | null>(null);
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
        <ReauthBody
          account={account}
          intro={`Sign in again to delete your account. You’ll then have ${RECENT_SIGN_IN_MINUTES} minutes.`}
          socialNames={socialNames}
          reauthKey={reauthKey}
          onSignedIn={onReauthed}
        />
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
    // The token this try sent, for asking Supabase Auth about it after a 401.
    const sent: { token: string | null } = { token: null };
    try {
      await deleteAccount(async () => {
        sent.token = await getToken();
        return sent.token;
      });
    } catch (err) {
      const found = deleteFailure(err);
      let failure: Failure;
      if ("check" in found) {
        // Still busy while Supabase Auth is asked: a gone account was deleted, so it's never told to sign in again or
        // that nothing was deleted. An account still there after a 5xx or a timeout may yet be on its way out.
        const status = sent.token === null ? "exists" : await accountStatusForToken(sent.token);
        if (status === "gone") return onDeleted();
        failure = found.check[status];
      } else {
        failure = found;
      }
      setDeleting(false);
      announce("");
      if ("outcome" in failure) {
        setConfirming(false);
        onOutcome(failure.outcome);
      } else {
        setError(failure.error);
      }
      return;
    }
    onDeleted();
  }

  return (
    // Not "Delete your account" again: that's the page's h1.
    <DeletionSection id={ACTION_TITLE_ID} title="Ready to delete" focusable>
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
          {error && (
            <ErrorLine id={ERROR_ID}>
              {error.text}
              {error.support && (
                <>
                  {" "}
                  <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
                    {SUPPORT_EMAIL}
                  </a>
                  .
                </>
              )}
            </ErrorLine>
          )}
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

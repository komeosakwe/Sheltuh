"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { HOST_DELETION_DAYS } from "@/lib/account-deletion";
import { ApiError, type GetToken } from "@/lib/api/client";
import { apiErrorCode } from "@/lib/api/error-code";
import { cancelAccountDeletion, requestAccountDeletion } from "@/lib/api/me";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { formatLongDate, formatLongDateAfterDays } from "@/lib/format";
import { DeletionSection, ErrorLine, useFocusById } from "./deletion-ui";

/** Request deletion (not requested yet): focus goes back there after a cancel. */
export const REQUEST_BUTTON_ID = "request-account-deletion";
/** The "Deletion requested on…" notice: focus goes there once sent. */
export const REQUESTED_NOTICE_ID = "account-deletion-requested";
const ERROR_ID = "account-deletion-request-error";
/** The section's h2. */
export const REQUEST_TITLE_ID = "deletion-request-title";

/** What a refused request or cancel sends the page to; the rest are said here. */
export type HostRequestOutcome = "signed-out" | "delete-instead" | "admin";

export const HOST_REQUEST_ERRORS = {
  tooMany: "Too many tries. Try again tomorrow.",
  send: "Couldn’t send your request. Try again.",
  cancel: "Couldn’t cancel your request. Try again.",
} as const;

function requestFailure(err: unknown, fallback: string): { outcome: HostRequestOutcome } | { message: string } {
  if (err instanceof SessionExpiredError) return { outcome: "signed-out" };
  if (!(err instanceof ApiError)) return { message: fallback };
  const code = apiErrorCode(err);
  if (err.status === 401) return { outcome: "signed-out" };
  if (err.status === 409 && code === "delete_instead") return { outcome: "delete-instead" };
  if (err.status === 409 && code === "admin_account") return { outcome: "admin" };
  // The allowance is new requests per day (ACCOUNT_DELETION_REQUEST_RATE_LIMIT), so not "an hour".
  if (err.status === 429) return { message: HOST_REQUEST_ERRORS.tooMany };
  return { message: fallback };
}

/**
 * A host's way to have their account deleted (docs/design/account-deletion.md §5.2, State F, item 8): support
 * closes the host page, then deletes the account, within HOST_DELETION_DAYS. Not requested: Request deletion
 * (no confirm step: it can be cancelled). Requested: when, when we'll finish by, and Cancel request. Both answer
 * with the open request's time (`onChange`); a refusal that changes the page is `onOutcome`.
 *
 * `hostPage` false: delete mode, for an account with a request still open whose host page support has already
 * closed (AccountDeletionState.requestedAt). It can delete itself now, so there's no Request deletion: only the open
 * request and its Cancel, and nothing once cancelled (focus then goes to `cancelledFocusId`).
 */
export default function HostDeletionRequest({
  requestedAt,
  hostPage = true,
  cancelledFocusId = REQUEST_BUTTON_ID,
  getToken,
  onChange,
  onOutcome,
  announce,
}: {
  requestedAt: string | null;
  hostPage?: boolean;
  cancelledFocusId?: string;
  getToken: GetToken;
  onChange: (requestedAt: string | null) => void;
  onOutcome: (outcome: HostRequestOutcome) => void;
  announce: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focusById = useFocusById();

  async function run(requesting: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    let next: string | null;
    try {
      ({ requestedAt: next } = requesting ? await requestAccountDeletion(getToken) : await cancelAccountDeletion(getToken));
    } catch (err) {
      setBusy(false);
      const failure = requestFailure(err, requesting ? HOST_REQUEST_ERRORS.send : HOST_REQUEST_ERRORS.cancel);
      if ("outcome" in failure) onOutcome(failure.outcome);
      else setError(failure.message);
      return;
    }
    setBusy(false);
    onChange(next);
    announce(next === null ? "Request cancelled." : "Request sent.");
    focusById(next === null ? (hostPage ? REQUEST_BUTTON_ID : cancelledFocusId) : REQUESTED_NOTICE_ID);
  }

  const errorLine = error && <ErrorLine id={ERROR_ID}>{error}</ErrorLine>;
  const describedBy = error ? ERROR_ID : undefined;

  if (requestedAt === null) {
    if (!hostPage) return null;
    return (
      <DeletionSection id={REQUEST_TITLE_ID} title="Request deletion">
        <p className="body-m">You can cancel the request until we start.</p>
        <div>
          <Button
            id={REQUEST_BUTTON_ID}
            variant="danger"
            size="lg"
            busy={busy}
            onClick={() => void run(true)}
            aria-describedby={describedBy}
            className="w-full sm:w-auto"
          >
            {busy ? "Sending…" : "Request deletion"}
          </Button>
        </div>
        {errorLine}
      </DeletionSection>
    );
  }

  return (
    <DeletionSection id={REQUEST_TITLE_ID} title={hostPage ? "Request deletion" : "Your deletion request"}>
      <div id={REQUESTED_NOTICE_ID} tabIndex={-1}>
        <Notice>
          <span className="flex flex-col gap-2">
            <span className="body-m font-semibold">Deletion requested on {formatLongDate(requestedAt)}</span>
            <span className="body-m">
              We&rsquo;ll finish by {formatLongDateAfterDays(requestedAt, HOST_DELETION_DAYS)}. Until then your account
              {hostPage ? " and host page work" : " works"} as normal.
            </span>
          </span>
        </Notice>
      </div>
      {!hostPage && (
        <p className="body-m">
          Your host page is already closed, so you can also delete your account yourself, below, straight away. Or
          cancel the request to keep your account.
        </p>
      )}
      <div>
        <Button
          variant="outline"
          size="lg"
          busy={busy}
          onClick={() => void run(false)}
          aria-describedby={describedBy}
          className="w-full sm:w-auto"
        >
          {busy ? "Cancelling…" : "Cancel request"}
        </Button>
      </div>
      {errorLine}
    </DeletionSection>
  );
}

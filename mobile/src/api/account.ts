import {
  DELETE_ACCOUNT_CONFIRM,
  type AccountDeletionMode,
  type AccountDeletionRequestErrorCode,
  type AccountDeletionRequestState,
  type AccountDeletionState,
  type DeleteAccountErrorCode,
  type DeleteAccountInput,
} from "~/shared";
import { ApiError, INCOMPLETE_MESSAGE, RequestAbortedError, type ApiClient, type GetToken } from "./client";
import { isRecord } from "./json";

/**
 * The signed-in account's own deletion (docs/architecture.md, "Account deletion"; the web's lib/api/me.ts
 * getAccountDeletion and deleteAccount): what deleting it would do, and the deletion itself. Every failure but the
 * caller's own cancel (RequestAbortedError) comes back as an AccountDeletionError whose `kind` says what to tell
 * the person.
 */

/**
 * What went wrong:
 * - `signed-out`: 401, the session is over (or the account is already gone);
 * - `recent-sign-in`: 403 `recent_sign_in_required`, this session didn't sign in within the last 10 minutes;
 * - `host` / `admin`: 409 `host_account` / `admin_account`, support deletes it (nothing changed);
 * - `support`: 409 `needs_support`, our support team closes this account (never says why; nothing changed);
 * - `delete-instead`: 409 `delete_instead` (a host's request, from an account that isn't a host any more);
 * - `rate-limited`: 429, `retryAfterMs` when the server said;
 * - `try-again`: 503 `try_again`, the account was busy (nothing changed);
 * - `unavailable`: 503 `account_deletion_unavailable`, this server can't delete accounts yet, so support does
 *   (nothing changed);
 * - `no-answer`: no clear answer (no connection, the timeout, a cut-off answer, any other 5xx, the API's own or a
 *   gateway's, any error without the API's JSON body): it may or may not have happened;
 * - `failed`: anything else the API said itself (a 400): nothing changed.
 */
export type AccountDeletionErrorKind =
  | "signed-out"
  | "recent-sign-in"
  | "host"
  | "admin"
  | "support"
  | "delete-instead"
  | "rate-limited"
  | "try-again"
  | "unavailable"
  | "no-answer"
  | "failed";

export class AccountDeletionError extends Error {
  constructor(
    public kind: AccountDeletionErrorKind,
    message: string,
    /** The HTTP status (0: no answer). */
    public status: number,
    /** How long the server asked us to wait (429, 503), in milliseconds; null when it didn't say. */
    public retryAfterMs: number | null = null,
    /** The answer wasn't the API's own (ApiError.bodyMissing): its message is the client's, not one to show. */
    public bodyMissing = false,
  ) {
    super(message);
    this.name = "AccountDeletionError";
  }
}

/** The error `code` DELETE /api/me (or a host's request) sends, when it's one of theirs. */
function deleteCodeOf(error: ApiError): DeleteAccountErrorCode | AccountDeletionRequestErrorCode | undefined {
  const code = error.body?.code;
  switch (code) {
    case "confirm_required":
    case "invalid_apple_authorization_code":
    case "recent_sign_in_required":
    case "host_account":
    case "admin_account":
    case "needs_support":
    case "delete_instead":
    case "try_again":
    case "account_deletion_unavailable":
      return code;
    default:
      return undefined;
  }
}

/** The kind of an API error, from its status and DELETE /api/me's code. */
export function accountDeletionErrorKind(error: ApiError): AccountDeletionErrorKind {
  const code = deleteCodeOf(error);
  if (error.status === 401) return "signed-out";
  if (error.status === 429) return "rate-limited";
  // Not the API's own answer (no JSON error body): it can't say nothing happened.
  if (error.bodyMissing) return "no-answer";
  if (error.status === 503 && code === "try_again") return "try-again";
  if (error.status === 503 && code === "account_deletion_unavailable") return "unavailable";
  // Any other 5xx, the API's own or a gateway's: the route may have run (and deleted) before it went wrong.
  if (error.status >= 500) return "no-answer";
  switch (error.status) {
    case 0:
      return "no-answer";
    case 403:
      return code === "recent_sign_in_required" ? "recent-sign-in" : "failed";
    case 409:
      return code === "admin_account"
        ? "admin"
        : code === "host_account"
          ? "host"
          : code === "needs_support"
            ? "support"
            : code === "delete_instead"
              ? "delete-instead"
              : "failed";
    default:
      return "failed";
  }
}

/** Any failure as an AccountDeletionError; the caller's own cancel goes on as it came. */
export function toAccountDeletionError(error: unknown): AccountDeletionError | RequestAbortedError {
  if (error instanceof AccountDeletionError || error instanceof RequestAbortedError) return error;
  if (error instanceof ApiError) {
    return new AccountDeletionError(accountDeletionErrorKind(error), error.message, error.status, error.retryAfterMs, error.bodyMissing);
  }
  return new AccountDeletionError("failed", error instanceof Error ? error.message : "Something went wrong.", 0);
}

const MODES: readonly AccountDeletionMode[] = ["delete", "host", "support", "admin"];

function isMode(value: unknown): value is AccountDeletionMode {
  return MODES.some((known) => known === value);
}

/** An ISO 8601 time the app can read. */
function isTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** GET /api/me/account-deletion's answer, checked (it decides what the screen offers); null when it isn't one. */
export function parseAccountDeletionState(data: unknown): AccountDeletionState | null {
  if (!isRecord(data)) return null;
  const { mode, recentSignIn, withdrawsBuyerDetails, upcoming, host } = data;
  if (!isMode(mode)) return null;
  if (typeof recentSignIn !== "boolean" || typeof withdrawsBuyerDetails !== "boolean") return null;
  if (!isRecord(upcoming) || !isCount(upcoming.bought) || !isCount(upcoming.received)) return null;
  const state: AccountDeletionState = {
    mode,
    recentSignIn,
    withdrawsBuyerDetails,
    upcoming: { bought: upcoming.bought, received: upcoming.received },
  };
  if (isRecord(host) && typeof host.name === "string") {
    state.host = { name: host.name, requestedAt: isTime(host.requestedAt) ? host.requestedAt : null };
  }
  // In every mode (an older server sends it only in `host`): absent stays absent.
  if ("requestedAt" in data) state.requestedAt = isTime(data.requestedAt) ? data.requestedAt : null;
  return state;
}

/**
 * What deleting the signed-in account would do (GET /api/me/account-deletion): its mode, whether this session
 * signed in recently enough to delete, and the upcoming events it holds tickets for.
 */
export async function getAccountDeletion(api: ApiClient, signal?: AbortSignal): Promise<AccountDeletionState> {
  let data: unknown;
  try {
    data = await api.request<unknown>("/me/account-deletion", { signal });
  } catch (error) {
    throw toAccountDeletionError(error);
  }
  const state = parseAccountDeletionState(data);
  if (!state) throw new AccountDeletionError("no-answer", INCOMPLETE_MESSAGE, 0);
  return state;
}

export interface DeleteAccountOptions {
  /** The re-authenticated session's token (AuthProvider's Reauthentication), instead of the app's session's. */
  getToken?: GetToken;
  /** Apple's single-use code from a fresh Sign in with Apple (iOS), so the server revokes Sheltüh's authorisation. */
  appleAuthorizationCode?: string;
}

/**
 * Deletes the signed-in account, at once (DELETE /api/me {"confirm": "DELETE"}). Resolves once it's deleted (or was
 * already). Every session of it is then useless: sign this phone out next. A `no-answer` failure may or may not
 * have deleted it: re-check the session before saying either.
 */
export async function deleteAccount(api: ApiClient, { getToken, appleAuthorizationCode }: DeleteAccountOptions = {}): Promise<void> {
  const body: DeleteAccountInput = { confirm: DELETE_ACCOUNT_CONFIRM, ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}) };
  try {
    // Only the route's own 204 is a deletion: any other 2xx didn't come from it (no answer, as far as we know).
    await api.request<void>("/me", { method: "DELETE", body, noContent: true, successStatus: 204, ...(getToken ? { getToken } : {}) });
  } catch (error) {
    throw toAccountDeletionError(error);
  }
}

/** A host's deletion request's answer, checked; null when it isn't one. */
function parseRequestState(data: unknown): AccountDeletionRequestState | null {
  if (!isRecord(data)) return null;
  const { requestedAt } = data;
  if (requestedAt === null) return { requestedAt: null };
  return isTime(requestedAt) ? { requestedAt } : null;
}

async function requestCall(api: ApiClient, path: string): Promise<AccountDeletionRequestState> {
  let data: unknown;
  try {
    data = await api.request<unknown>(path, { method: "POST" });
  } catch (error) {
    throw toAccountDeletionError(error);
  }
  const state = parseRequestState(data);
  if (!state) throw new AccountDeletionError("no-answer", INCOMPLETE_MESSAGE, 0);
  return state;
}

/**
 * A host asks support to close their account (POST /api/me/account-deletion): resolves to when the open request was
 * made (asking again answers the same one). `delete-instead` for an account that isn't a host any more, `admin`,
 * `rate-limited`, `try-again`.
 */
export function requestAccountDeletion(api: ApiClient): Promise<AccountDeletionRequestState> {
  return requestCall(api, "/me/account-deletion");
}

/** Cancels a host's open deletion request (POST /api/me/account-deletion/cancel): `requestedAt` null. Idempotent. */
export function cancelAccountDeletion(api: ApiClient): Promise<AccountDeletionRequestState> {
  return requestCall(api, "/me/account-deletion/cancel");
}

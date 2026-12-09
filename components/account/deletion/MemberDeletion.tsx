"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { HOST_DELETION_DAYS } from "@/lib/account-deletion";
import { ApiError } from "@/lib/api/client";
import { getAccountDeletion } from "@/lib/api/me";
import type { AccountDeletionState } from "@/lib/api/types";
import type { AccountRef } from "@/lib/auth/account";
import { SessionExpiredError, useAuth } from "@/lib/auth/AuthContext";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { DELETE_HEAD } from "../account-heads";
import AccountPageHead from "../AccountPageHead";
import { linkClass } from "../ProfileCard";
import DeleteAccountAction, { ACTION_TITLE_ID, DELETE_BUTTON_ID, type DeleteOutcome } from "./DeleteAccountAction";
import DeletionLists, { DELETED_TITLE_ID } from "./DeletionLists";
import { DeletionSection, useFocusById } from "./deletion-ui";
import HostDeletionRequest, { type HostRequestOutcome } from "./HostDeletionRequest";

const SIGN_IN_AGAIN_TITLE_ID = "deletion-sign-in-again-title";
const HOST_TITLE_ID = "deletion-host-title";
const ADMIN_TITLE_ID = "deletion-admin-title";
const RETRY_ID = "deletion-retry";

/** GET /api/me/account-deletion's answer: the state, a failure (State C), or signed out by the server (State G). */
type Loaded = { kind: "ready"; state: AccountDeletionState } | { kind: "error" } | { kind: "signed-out" };

/** Why the page is loading again, for where focus goes once it has. */
type Reload = "retry" | "reauthed" | "outcome";

function loadFailure(err: unknown): Loaded {
  if (err instanceof SessionExpiredError) return { kind: "signed-out" };
  if (err instanceof ApiError && err.status === 401) return { kind: "signed-out" };
  return { kind: "error" };
}

/** The h2 of what's now shown, for focus after a reload that changed the page. */
function titleOf(loaded: Loaded): string {
  if (loaded.kind === "signed-out") return SIGN_IN_AGAIN_TITLE_ID;
  if (loaded.kind === "error") return RETRY_ID;
  if (loaded.state.mode === "host") return HOST_TITLE_ID;
  if (loaded.state.mode === "admin") return ADMIN_TITLE_ID;
  return DELETED_TITLE_ID;
}

function plural(n: number): string {
  return `${n} ${n === 1 ? "event" : "events"}`;
}

/** "You have tickets for upcoming events" (only when there are any): they stay valid, from the emails. */
function UpcomingTickets({ upcoming, email }: { upcoming: AccountDeletionState["upcoming"]; email: string }) {
  if (upcoming.bought + upcoming.received === 0) return null;
  return (
    <Notice>
      <span className="flex flex-col gap-2">
        <span className="body-m font-semibold">You have tickets for upcoming events</span>
        {upcoming.bought > 0 && <span className="mono-m">Bought: {plural(upcoming.bought)}</span>}
        {upcoming.received > 0 && <span className="mono-m">Sent to you: {plural(upcoming.received)}</span>}
        <span className="body-m">
          They stay valid. Their QR codes were emailed to <span className="break-words">{email}</span>. Once your account
          is deleted you can&rsquo;t see them in My tickets, so keep those emails.
        </span>
      </span>
    </Notice>
  );
}

/** "Only want to leave Who's Going? Delete your profile instead." */
function ProfileInsteadLine() {
  return (
    <p className="body-s text-muted">
      Only want to leave Who&rsquo;s Going?{" "}
      <Link href="/account#privacy-title" className={linkClass}>
        Delete your profile instead
      </Link>
      . Your account, tickets and saves stay.
    </p>
  );
}

/**
 * /account/delete for the signed-in account (docs/design/account-deletion.md §5.2): loads what deleting it would
 * do (GET /api/me/account-deletion), then, by its mode, delete mode (State D: the lists, upcoming tickets, then
 * DeleteAccountAction), host mode (State F: HostDeletionRequest) or admin mode (State H: no button). Loading is
 * State B, a failure State C (Try again), and a 401 State G (sign in again, then it loads again). Every call is
 * this account's only (`getAccessTokenFor`): if another account signs in meanwhile, nothing is sent with its token.
 * `onDeleted`: DELETE /api/me answered 204. Status changes are said in one polite region at the end.
 */
export default function MemberDeletion({
  userId,
  email,
  onDeleted,
}: {
  userId: string | undefined;
  email: string | undefined;
  onDeleted: () => void;
}) {
  const { getAccessTokenFor } = useAuth();
  const account = useMemo<AccountRef>(() => ({ userId, email }), [userId, email]);
  const getToken = useCallback(() => getAccessTokenFor(account), [getAccessTokenFor, account]);
  const shownEmail = email ?? "your email";

  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ version: number; value: Loaded } | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<"host" | "delete-instead" | null>(null);
  const [reauthKey, setReauthKey] = useState(0);
  const [status, setStatus] = useState("");
  const reloadFor = useRef<Reload | null>(null);
  const focusById = useFocusById();

  useEffect(() => {
    const controller = new AbortController();
    const settle = (value: Loaded) => {
      if (controller.signal.aborted) return;
      setLoaded({ version, value });
      const why = reloadFor.current;
      reloadFor.current = null;
      if (why === null) return;
      if (why === "reauthed" && value.kind === "ready" && value.state.mode === "delete") {
        if (value.state.recentSignIn) {
          setStale(false);
          setStatus("Confirmed. You can delete your account now.");
          focusById(DELETE_BUTTON_ID);
        } else {
          // Still not recent enough (the sign-in in the other tab wasn't this one's): a fresh form.
          setReauthKey((key) => key + 1);
          focusById(ACTION_TITLE_ID);
        }
        return;
      }
      if (why === "retry" && value.kind === "error") return; // Focus stays on Try again.
      if (value.kind === "signed-out") setReauthKey((key) => key + 1);
      focusById(titleOf(value));
    };
    getAccountDeletion(getToken, controller.signal).then(
      (state) => settle({ kind: "ready", state }),
      (err: unknown) => settle(loadFailure(err)),
    );
    return () => controller.abort();
  }, [version, getToken, focusById]);

  const reload = (why: Reload) => {
    reloadFor.current = why;
    setStatus("");
    setVersion((v) => v + 1);
  };

  const signedOutByServer = () => {
    setLoaded({ version, value: { kind: "signed-out" } });
    setReauthKey((key) => key + 1);
    focusById(SIGN_IN_AGAIN_TITLE_ID);
  };

  const onDeleteOutcome = (outcome: DeleteOutcome) => {
    if (outcome === "signed-out") return signedOutByServer();
    if (outcome === "stale") {
      setStale(true);
      setReauthKey((key) => key + 1);
      focusById(ACTION_TITLE_ID);
      return;
    }
    if (outcome === "host") setNotice("host");
    reload("outcome");
  };

  const onHostOutcome = (outcome: HostRequestOutcome) => {
    if (outcome === "signed-out") return signedOutByServer();
    if (outcome === "delete-instead") setNotice("delete-instead");
    reload("outcome");
  };

  const statusRegion = (
    <p role="status" className="sr-only">
      {status}
    </p>
  );

  /** The page in its current state; the status region stays after it, mounted throughout, so changes are said. */
  const renderBody = (): ReactNode => {
    if (loaded === null) {
      return (
        <>
          <AccountPageHead {...DELETE_HEAD} />
          <LoadingState text="Loading your account…" />
        </>
      );
    }

    const value = loaded.value;
    const pending = loaded.version !== version;

    if (value.kind === "error") {
      return (
        <>
          <AccountPageHead {...DELETE_HEAD} />
          <div className="flex flex-col gap-3">
            <Notice tone="danger" role="alert">
              Couldn&rsquo;t load your account. Check your connection, then try again.
            </Notice>
            <div>
              <Button id={RETRY_ID} variant="outline" busy={pending} onClick={() => reload("retry")} className="w-full sm:w-auto">
                {pending ? "Trying again…" : "Try again"}
              </Button>
            </div>
          </div>
        </>
      );
    }

    if (value.kind === "signed-out") {
      return (
        <>
          <AccountPageHead {...DELETE_HEAD} />
          <DeletionSection id={SIGN_IN_AGAIN_TITLE_ID} title="Sign in again" focusable>
            <p className="body-m">You&rsquo;ve been signed out. Sign in again to delete your account.</p>
            <InlineReauth
              key={reauthKey}
              expectedAccount={account}
              differentAccountText={`You’re signed in as a different account. Sign in as ${shownEmail} to delete this account.`}
              onSignedIn={() => reload("reauthed")}
            />
          </DeletionSection>
        </>
      );
    }

    const { state } = value;
    const hostName = state.host?.name || undefined;
    const signedInLine = (
      <p className="body-s text-muted">
        Signed in as <span className="break-words">{shownEmail}</span>
      </p>
    );

    return (
      <>
        <AccountPageHead {...DELETE_HEAD} />
        <div className="flex flex-col gap-10">
          <div className="flex flex-col gap-3">
            {signedInLine}
            {state.mode === "host" && notice === "host" && (
              <Notice>This account has a host page, so you can&rsquo;t delete it yourself. Request deletion below.</Notice>
            )}
            {state.mode === "delete" && notice === "delete-instead" && (
              <Notice>Your account no longer has a host page, so you can delete it yourself.</Notice>
            )}
            {state.mode !== "admin" && <UpcomingTickets upcoming={state.upcoming} email={shownEmail} />}
          </div>

          {state.mode === "host" && (
            <DeletionSection id={HOST_TITLE_ID} title={hostName ? `Your host page: ${hostName}` : "Your host page"} focusable>
              <p className="body-m">
                Because you host on Sheltüh, we close your account for you. That way ticket buyers, refunds and payouts
                are looked after first.
              </p>
              <p className="body-m">
                We&rsquo;ll close {hostName ?? "your host page"} and delete your account within {HOST_DELETION_DAYS} days
                of your request, and email <span className="break-words">{shownEmail}</span> when it&rsquo;s done. If you have
                upcoming events with tickets sold, we&rsquo;ll contact you first about them.
              </p>
            </DeletionSection>
          )}

          {state.mode === "admin" && (
            <DeletionSection id={ADMIN_TITLE_ID} title="Admin account" focusable>
              <p className="body-m">
                Admin accounts can&rsquo;t be deleted here. Email{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
                  {SUPPORT_EMAIL}
                </a>{" "}
                and we&rsquo;ll remove your admin access, then delete the account.
              </p>
            </DeletionSection>
          )}

          <DeletionLists withdrawsBuyerDetails={state.withdrawsBuyerDetails} host={state.mode === "host"} privacyLine />

          {state.mode !== "admin" && <ProfileInsteadLine />}

          {state.mode === "delete" && (
            <DeleteAccountAction
              account={account}
              needsReauth={!state.recentSignIn || stale}
              stale={stale}
              reauthKey={reauthKey}
              getToken={getToken}
              onReauthed={() => reload("reauthed")}
              onDeleted={onDeleted}
              onOutcome={onDeleteOutcome}
              announce={setStatus}
            />
          )}

          {state.mode === "host" && (
            <HostDeletionRequest
              requestedAt={state.host?.requestedAt ?? null}
              getToken={getToken}
              onChange={(requestedAt) =>
                setLoaded({
                  version: loaded.version,
                  value: { kind: "ready", state: { ...state, host: { name: hostName ?? "", requestedAt } } },
                })
              }
              onOutcome={onHostOutcome}
              announce={setStatus}
            />
          )}
        </div>
      </>
    );
  };

  return (
    <>
      {renderBody()}
      {statusRegion}
    </>
  );
}

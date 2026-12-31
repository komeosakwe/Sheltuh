"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { HOST_REPLY_DAYS, PROFILE_VS_ACCOUNT, SALES_RECORDS_KEPT, SUPPORT_CLOSES_ACCOUNT } from "@/lib/account-deletion";
import { ApiError } from "@/lib/api/client";
import { apiErrorCode } from "@/lib/api/error-code";
import { getAccountDeletion } from "@/lib/api/me";
import type { AccountDeletionState } from "@/lib/api/types";
import { sameAccount } from "@/lib/auth/account";
import { accountStatusForToken } from "@/lib/auth/account-status";
import { SessionExpiredError, useAuth } from "@/lib/auth/AuthContext";
import { offeredOAuthProviders } from "@/lib/auth/oauth";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { DELETE_HEAD } from "../account-heads";
import AccountPageHead from "../AccountPageHead";
import { linkClass } from "../ProfileCard";
import DeleteAccountAction, { ACTION_TITLE_ID, DELETE_BUTTON_ID, ReauthBody, type DeleteOutcome } from "./DeleteAccountAction";
import DeletionLists from "./DeletionLists";
import { DeletionSection, socialOnlyReauth, useFocusById, type DeletionAccount } from "./deletion-ui";
import HostDeletionRequest, { type HostRequestOutcome } from "./HostDeletionRequest";

const SIGN_IN_AGAIN_TITLE_ID = "deletion-sign-in-again-title";
const SWITCHED_TITLE_ID = "deletion-switched-title";
const HOST_TITLE_ID = "deletion-host-title";
const ADMIN_TITLE_ID = "deletion-admin-title";
const SUPPORT_TITLE_ID = "deletion-support-title";
/** SUPPORT_CLOSES_ACCOUNT around the address, so the address can be a link: the words stay exactly its own. */
const [SUPPORT_CLOSES_BEFORE, SUPPORT_CLOSES_AFTER] = SUPPORT_CLOSES_ACCOUNT.split(SUPPORT_EMAIL);
const UNAVAILABLE_TITLE_ID = "deletion-unavailable-title";
/** The notice that explains why the page changed (a 409): focus goes there. */
const PAGE_NOTICE_ID = "deletion-page-notice";

/**
 * GET /api/me/account-deletion's answer: the state, a failure (State C), signed out by the server (State G), or
 * `unavailable`: this server can't delete accounts yet (503 `account_deletion_unavailable`), so support does.
 */
type Loaded = { kind: "ready"; state: AccountDeletionState } | { kind: "error" } | { kind: "signed-out" } | { kind: "unavailable" };

/**
 * Why the page is loading again, for where focus goes once it has: `retry` (Try again, or opened for a newly chosen
 * account) the h1; `reauthed` Delete account once confirmed; `outcome` the h2 of what's now shown; the two notices
 * themselves when they explain the change.
 */
type Reload = "retry" | "reauthed" | "outcome" | "host-notice" | "delete-instead-notice";

/** The answer, once a 401's account has been asked about (a gone account is handled before this). */
function loadFailure(err: unknown): Loaded {
  if (err instanceof SessionExpiredError) return { kind: "signed-out" };
  if (err instanceof ApiError && err.status === 401) return { kind: "signed-out" };
  if (err instanceof ApiError && apiErrorCode(err) === "account_deletion_unavailable") return { kind: "unavailable" };
  return { kind: "error" };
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

/** "Only want to leave Who's Going? Delete your profile instead." and what that does (PROFILE_VS_ACCOUNT). */
function ProfileInsteadLine() {
  return (
    <p className="body-s text-muted">
      Only want to leave Who&rsquo;s Going?{" "}
      <Link href="/account#privacy-title" className={linkClass}>
        Delete your profile instead
      </Link>
      . {PROFILE_VS_ACCOUNT.profile}
    </p>
  );
}

/** A notice that explains why the page just changed: focus is sent to it (tabIndex -1). */
function PageNotice({ children }: { children: ReactNode }) {
  return (
    <div id={PAGE_NOTICE_ID} tabIndex={-1}>
      <Notice>{children}</Notice>
    </div>
  );
}

/**
 * /account/delete for `account`, the account the page was opened for (pinned by AccountDeletion: it's never
 * swapped for whoever signs in meanwhile; docs/design/account-deletion.md §5.2). Loads what deleting it would do
 * (GET /api/me/account-deletion), then, by its mode, delete mode (State D: the lists, upcoming tickets, then
 * DeleteAccountAction), host mode (State F: HostDeletionRequest), support mode (our support team closes it:
 * SUPPORT_CLOSES_ACCOUNT and nothing about why; no button) or admin mode (State H: no button). Loading is
 * State B, a failure State C (Try again), and a 401 State G (sign in again, then it loads again).
 *
 * Every call is `account`'s only (`getAccessTokenFor`): with another account signed in here (`live`, e.g. signed in
 * with the wrong Google account in "Sign in in a new tab"), nothing is sent, and the page says so: sign in again as
 * `account`, or "Continue as this account" (`onRepin`, an explicit choice that starts the page again for `live`).
 * Signed out here (`liveStatus`), it asks to sign in again as `account`.
 *
 * A 401 may mean the account is gone (a deletion whose answer never arrived, or by another device): before saying
 * "sign in again", the token that was refused, or the last one sent before this browser was signed out, is asked
 * about (lib/auth/account-status.ts): gone is `onDeleted`, never "sign in again to delete". Status changes are said
 * in one polite region at the end.
 */
export default function MemberDeletion({
  account,
  live,
  liveStatus,
  focusOnLoad = false,
  onRepin,
  onDeleted,
}: {
  account: DeletionAccount;
  /** Who's signed in here now (null: nobody, or still loading). */
  live: DeletionAccount | null;
  liveStatus: "loading" | "signed-in" | "signed-out";
  /** Opened by "Continue as this account": focus goes to the h1 once loaded. */
  focusOnLoad?: boolean;
  onRepin: () => void;
  onDeleted: () => void;
}) {
  const { getAccessTokenFor, configured } = useAuth();
  const socialNames = socialOnlyReauth(account, offeredOAuthProviders(configured));
  const shownEmail = account.email ?? "your email";

  // The last token sent for this account: asked about if this browser is then signed out (it may be gone).
  const [sentToken, setSentToken] = useState<string | null>(null);
  // Always the current session's check (it reads the session when called), but one getter per account: a new
  // auth value (another account signing in) neither reloads the page nor lets an old getter hand over its token.
  const tokenFor = useRef(getAccessTokenFor);
  // Likewise the latest onDeleted, for the effects below: a new one never reloads the page.
  const onDeletedNow = useRef(onDeleted);
  useEffect(() => {
    tokenFor.current = getAccessTokenFor;
    onDeletedNow.current = onDeleted;
  });
  const getToken = useCallback(async () => {
    const token = await tokenFor.current(account);
    setSentToken(token);
    return token;
  }, [account]);

  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ version: number; value: Loaded } | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<"host" | "delete-instead" | null>(null);
  const [reauthKey, setReauthKey] = useState(0);
  const [status, setStatus] = useState("");
  const reloadFor = useRef<Reload | null>(focusOnLoad ? "retry" : null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const focusById = useFocusById();

  useEffect(() => {
    const controller = new AbortController();
    const sent: { token: string | null } = { token: null };
    const settle = (value: Loaded) => {
      if (controller.signal.aborted) return;
      setLoaded({ version, value });
      const why = reloadFor.current;
      reloadFor.current = null;
      if (value.kind === "signed-out") setReauthKey((key) => key + 1);
      if (why === null) return;
      if (value.kind === "error") {
        if (why !== "retry") focusById(headRef); // On Try again, focus stays on it.
        return;
      }
      if (value.kind === "signed-out") return focusById(SIGN_IN_AGAIN_TITLE_ID);
      if (value.kind === "unavailable") return focusById(UNAVAILABLE_TITLE_ID);
      const { mode, recentSignIn } = value.state;
      if (why === "reauthed" && mode === "delete") {
        if (recentSignIn) {
          setStale(false);
          setStatus("Confirmed. You can delete your account now.");
          focusById(DELETE_BUTTON_ID);
        } else {
          // Still not recent enough (the sign-in elsewhere wasn't this session's): a fresh form.
          setReauthKey((key) => key + 1);
          focusById(ACTION_TITLE_ID);
        }
        return;
      }
      if ((why === "host-notice" && mode !== "admin") || (why === "delete-instead-notice" && mode === "delete")) {
        return focusById(PAGE_NOTICE_ID);
      }
      if (why === "retry") return focusById(headRef);
      focusById(mode === "host" ? HOST_TITLE_ID : mode === "admin" ? ADMIN_TITLE_ID : mode === "support" ? SUPPORT_TITLE_ID : headRef);
    };
    getAccountDeletion(async () => {
      sent.token = await getToken();
      return sent.token;
    }, controller.signal).then(
      (state) => settle({ kind: "ready", state }),
      async (err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401 && sent.token !== null) {
          const answer = await accountStatusForToken(sent.token);
          if (controller.signal.aborted) return;
          if (answer === "gone") return onDeletedNow.current();
          if (answer === "unknown") return settle({ kind: "error" });
        }
        settle(loadFailure(err));
      },
    );
    return () => controller.abort();
  }, [version, getToken, focusById]);

  // Signed out here (its session ended): was it because the account is gone? Asked once per token.
  const liveSignedOut = liveStatus === "signed-out";
  const [checkedToken, setCheckedToken] = useState<string | null>(null);
  const checkingSignOut = liveSignedOut && sentToken !== null && checkedToken !== sentToken;
  useEffect(() => {
    if (!checkingSignOut || sentToken === null) return;
    let current = true;
    void accountStatusForToken(sentToken).then((answer) => {
      if (!current) return;
      if (answer === "gone") onDeletedNow.current();
      else setCheckedToken(sentToken);
    });
    return () => {
      current = false;
    };
  }, [checkingSignOut, sentToken]);

  // Another account signed in here: said, and focus goes to the section that offers the ways on.
  const liveIsOther = live !== null && !sameAccount(live, account);
  const otherEmail = live?.email ?? "another account";
  useEffect(() => {
    if (liveIsOther) document.getElementById(SWITCHED_TITLE_ID)?.focus();
  }, [liveIsOther, otherEmail]);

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
    if (outcome === "host") {
      setNotice("host");
      return reload("host-notice");
    }
    reload("outcome");
  };

  const onHostOutcome = (outcome: HostRequestOutcome) => {
    if (outcome === "signed-out") return signedOutByServer();
    if (outcome === "delete-instead") {
      setNotice("delete-instead");
      return reload("delete-instead-notice");
    }
    reload("outcome");
  };

  const head = <AccountPageHead {...DELETE_HEAD} titleRef={headRef} />;

  const signInAgain = (
    <>
      {head}
      <DeletionSection id={SIGN_IN_AGAIN_TITLE_ID} title="Sign in again" focusable>
        <p className="body-m">You&rsquo;ve been signed out.</p>
        <ReauthBody
          account={account}
          intro="Sign in again to delete your account."
          socialNames={socialNames}
          reauthKey={reauthKey}
          onSignedIn={() => reload("reauthed")}
        />
      </DeletionSection>
    </>
  );

  /** The page in its current state; the status region stays after it, mounted throughout, so changes are said. */
  const renderBody = (): ReactNode => {
    if (liveIsOther) {
      return (
        <>
          {head}
          <DeletionSection id={SWITCHED_TITLE_ID} title="Signed in as a different account" focusable>
            <p className="body-m">
              You&rsquo;re now signed in as <span className="break-words font-semibold">{otherEmail}</span>, not{" "}
              <span className="break-words">{shownEmail}</span>. Nothing will be deleted for either account until you
              choose.
            </p>
            <div>
              <Button variant="outline" size="lg" onClick={onRepin} className="w-full sm:w-auto">
                Continue as this account
              </Button>
            </div>
            <ReauthBody
              account={account}
              intro={`Or sign in again as ${shownEmail} to delete that account.`}
              socialNames={socialNames}
              reauthKey={reauthKey}
              onSignedIn={() => reload("reauthed")}
            />
          </DeletionSection>
        </>
      );
    }

    if (liveSignedOut) {
      if (checkingSignOut) {
        return (
          <>
            {head}
            <LoadingState text="Checking your account…" />
          </>
        );
      }
      return signInAgain;
    }

    if (loaded === null) {
      return (
        <>
          {head}
          <LoadingState text="Loading your account…" />
        </>
      );
    }

    const value = loaded.value;
    const pending = loaded.version !== version;

    if (value.kind === "error") {
      return (
        <>
          {head}
          <div className="flex flex-col gap-3">
            {/* Keyed by the try: a failed Try again mounts a new alert, so it's said again. */}
            <Notice key={loaded.version} tone="danger" role="alert">
              Couldn&rsquo;t load your account. Check your connection, then try again.
            </Notice>
            <div>
              <Button variant="outline" busy={pending} onClick={() => reload("retry")} className="w-full sm:w-auto">
                {pending ? "Trying again…" : "Try again"}
              </Button>
            </div>
          </div>
        </>
      );
    }

    if (value.kind === "signed-out") return signInAgain;

    if (value.kind === "unavailable") {
      return (
        <>
          {head}
          <DeletionSection id={UNAVAILABLE_TITLE_ID} title="Contact support" focusable>
            <p className="body-m">
              You can&rsquo;t delete your account here yet. Email{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
                {SUPPORT_EMAIL}
              </a>{" "}
              from <span className="break-words">{shownEmail}</span> to have it deleted.
            </p>
          </DeletionSection>
        </>
      );
    }

    const { state } = value;
    const hostName = state.host?.name || undefined;

    return (
      <>
        {head}
        <div className="flex flex-col gap-10">
          <div className="flex flex-col gap-3">
            <p className="body-s text-muted">
              Signed in as <span className="break-words">{shownEmail}</span>
            </p>
            {state.mode === "host" && notice === "host" && (
              <PageNotice>
                This account has a host page, so you can&rsquo;t delete it yourself. Request deletion below.
              </PageNotice>
            )}
            {state.mode === "delete" && notice === "host" && (
              <PageNotice>
                Our support team needs to delete this account for you. Email{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
                  {SUPPORT_EMAIL}
                </a>
                .
              </PageNotice>
            )}
            {state.mode === "delete" && notice === "delete-instead" && (
              <PageNotice>Your account no longer has a host page, so you can delete it yourself.</PageNotice>
            )}
            {state.mode !== "admin" && <UpcomingTickets upcoming={state.upcoming} email={shownEmail} />}
          </div>

          {state.mode === "host" && (
            <DeletionSection id={HOST_TITLE_ID} title={hostName ? `Your host page: ${hostName}` : "Your host page"} focusable>
              <p className="body-m">
                Because you host on Sheltüh, you can&rsquo;t delete your account yourself. That way ticket buyers,
                refunds and payouts are looked after first.
              </p>
              <p className="body-m">
                We&rsquo;ll reply to <span className="break-words">{shownEmail}</span> within {HOST_REPLY_DAYS} days of
                your request about closing {hostName ?? "your host page"} and your account. {SALES_RECORDS_KEPT} If you have
                upcoming events with tickets sold, we&rsquo;ll ask you about them first.
              </p>
            </DeletionSection>
          )}

          {state.mode === "support" && (
            <DeletionSection id={SUPPORT_TITLE_ID} title="Contact support" focusable>
              <p className="body-m">
                {SUPPORT_CLOSES_BEFORE}
                <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>
                  {SUPPORT_EMAIL}
                </a>
                {SUPPORT_CLOSES_AFTER}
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
            // An open request from when it hosted (support has closed the host page since): it can still be cancelled.
            <HostDeletionRequest
              requestedAt={state.requestedAt ?? null}
              hostPage={false}
              cancelledFocusId={ACTION_TITLE_ID}
              getToken={getToken}
              onChange={(requestedAt) =>
                setLoaded({ version: loaded.version, value: { kind: "ready", state: { ...state, requestedAt } } })
              }
              onOutcome={onHostOutcome}
              announce={setStatus}
            />
          )}

          {state.mode === "delete" && (
            <DeleteAccountAction
              account={account}
              socialNames={socialNames}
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
                  value: { kind: "ready", state: { ...state, requestedAt, host: { name: hostName ?? "", requestedAt } } },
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
      <p role="status" className="sr-only">
        {liveIsOther ? `You’re now signed in as ${otherEmail}.` : status}
      </p>
    </>
  );
}

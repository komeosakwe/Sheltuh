import { useRouter } from "expo-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { Alert, AppState, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import {
  followOrganiser,
  getFollowingIds,
  getMyOrganiser,
  getSavedIds,
  MemberError,
  saveEvent,
  unfollowOrganiser,
  unsaveEvent,
} from "~/api/member";
import { useApiClient } from "~/api/useApiClient";
import { resendSignUpCodeErrorCopy } from "~/auth/auth-errors";
import { useAuth, type SessionCheck } from "~/auth/AuthProvider";
import type { ProviderOutcome, ProviderTap } from "~/auth/ProviderButtons";
import { announceQueued } from "~/ui/announce";
import { SIGNED_IN_ANNOUNCEMENT } from "./leave-account";
import { MemberStore, type MemberAction, type MemberCalls, type MemberFailure, type MemberSnapshot } from "./member-store";
import { CONFIRM_EMAIL_MESSAGE, failureWords, settledWords, type MemberReason } from "./member-words";
import { SignInPrompt } from "./SignInPrompt";

/** Where the prompt's Sign in goes: the fan side's own sign-in, which comes back to where the fan was. */
export const FAN_SIGN_IN = "/account/sign-in";
/** Where "Create an account" goes: the fan side's own sign-up (then the emailed code), which comes back too. */
export const FAN_SIGN_UP = "/account/sign-up";

/**
 * Where the account stands: signed in, signed out, a stored session that couldn't be refreshed ("offline": Save and
 * Follow say so rather than ask to sign in), or not known yet ("loading": taps are ignored, the buttons busy).
 */
export type MemberStatus = "signed-in" | "signed-out" | "offline" | "loading";

/** Said when Save or Follow is tapped while the stored session can't be refreshed. */
export const OFFLINE_TITLE = "You’re offline";
export const OFFLINE_MESSAGE = "Sheltüh couldn’t check your sign-in. Check your connection, then try again.";

/** The alert's title for a Continue with Apple or Google that failed after the prompt was closed. */
export const PROVIDER_FAILED_TITLE = "Couldn’t sign in";

export interface MemberContextValue {
  /** A fan account is signed in (the door's sign-in is the same account). */
  signedIn: boolean;
  status: MemberStatus;
  /** The saved and followed ids have been read since the account signed in (until then, Save and Follow are busy). */
  loaded: boolean;
  /** The last read of the ids failed: Save and Follow stop showing busy (their taps work, the API is idempotent). */
  readFailed: boolean;
  /** The account's own host's id (GET /organisers/me, any status), once read; null signed out, unread or none. */
  ownOrganiserId: string | null;
  /** How many events are saved and hosts followed (Me's profile line, App v8 F1); null until the ids are read. */
  counts: { saved: number; following: number } | null;
  /** Reads the saved and followed ids again (a pull to refresh, Saved coming into view). Never rejects. */
  refresh(): void;
  isSaved(eventId: string): boolean;
  /** Marks events from a page of the account's saved events as saved (the ids read may be older or not in yet). */
  markSaved(eventIds: readonly string[]): void;
  /** Saves or unsaves, shown at once; signed out, it opens the sign-in prompt instead. Ignored while one is out. */
  toggleSave(eventId: string, opener?: RefObject<HostInstance | null>): void;
  isFollowing(organiserId: string): boolean;
  /** Follows or unfollows, as toggleSave. `hostName` is said once it's settled ("Following {host}"). */
  toggleFollow(organiserId: string, opener?: RefObject<HostInstance | null>, hostName?: string): void;
  /** A save or follow for this id is out (for a button's busy state). */
  isPending(action: MemberAction, id: string): boolean;
  /**
   * True when signed in. Otherwise false: signed out, it opens the sign-in prompt ("Sign in to save events" /
   * "… follow hosts" / "… join the waitlist"; `opener` gets focus back when it closes); offline, it says so; loading,
   * nothing. `afterSignIn` is the pending action (§5.10): run once, as soon as the fan has signed in (or created an
   * account) from this prompt; dropped as a pending save is (backing out of the account screens, a sign-out or
   * another account first).
   */
  requireMember(reason: MemberReason, opener?: RefObject<HostInstance | null>, afterSignIn?: () => void): boolean;
  /**
   * The signed-in account's email isn't confirmed (the API said so): the alert titled `title` offering "Send code",
   * which emails a code and opens the code screen (as a refused Save's 403). OK only without the account's address.
   */
  askToConfirmEmail(title: string): void;
}

const MemberContext = createContext<MemberContextValue | null>(null);

export function useMember(): MemberContextValue {
  const value = useContext(MemberContext);
  if (!value) throw new Error("useMember is used outside MemberProvider.");
  return value;
}

/**
 * Me's profile line (App v8 F1): the saved and followed counts once read; null until then, signed out, or outside
 * the fan side (no provider: nothing to count).
 */
export function useMemberCounts(): { saved: number; following: number } | null {
  return useContext(MemberContext)?.counts ?? null;
}

/** The fan side's account screens tell the provider they're open (src/fan/member/AccountScreen.tsx). */
interface AccountFlow {
  /** An account screen opened; the returned function is called when it closes. */
  enter(): () => void;
}

const AccountFlowContext = createContext<AccountFlow | null>(null);

/**
 * Marks an account screen as open while it's mounted (a screen popped by Back goes once its transition ends), so
 * backing out of all of them without signing in drops the save or follow the sign-in prompt was opened for. Nothing
 * outside MemberProvider.
 */
export function useAccountFlow(): void {
  const flow = useContext(AccountFlowContext);
  useEffect(() => flow?.enter(), [flow]);
}

/** The account's calls, bound to the API client. */
export function memberCalls(api: ApiClient): MemberCalls {
  return {
    save: (id, signal) => saveEvent(api, id, signal),
    unsave: (id, signal) => unsaveEvent(api, id, signal),
    follow: (id, signal) => followOrganiser(api, id, signal),
    unfollow: (id, signal) => unfollowOrganiser(api, id, signal),
    savedIds: (signal) => getSavedIds(api, signal),
    followingIds: (signal) => getFollowingIds(api, signal),
  };
}

const EMPTY: MemberSnapshot = { saved: new Set(), following: new Set(), pending: new Set(), loaded: false, readFailed: false };
const noSubscribe = () => () => undefined;
const emptySnapshot = () => EMPTY;

/**
 * What was asked for signed out, done once the fan signs in from the prompt (§5.10): a save or follow (done here, once
 * the account's ids are read), or another screen's action (`run`: a waitlist join, run as soon as they've signed in).
 */
type PromptTarget =
  | {
      kind: MemberAction;
      id: string;
      /** The host's name, for "Following {host}". */
      name?: string;
    }
  | { kind: "run"; run: () => void };

type PendingAction = PromptTarget & {
  /** The account that signed in since it was asked for: null until one has. */
  account: string | null;
};

/** The same save or follow (of the same id), or the same other screen's action. */
function sameTarget(a: PromptTarget, b: PromptTarget): boolean {
  if (a.kind === "run" || b.kind === "run") return a.kind === "run" && b.kind === "run" && a.run === b.run;
  return a.kind === b.kind && a.id === b.id;
}

/** Where a 403's "Send code" goes: the code screen, for a signed-in account confirming its email. */
const CONFIRM_EMAIL_ROUTE = "/account/verify-email";

/**
 * The signed-in account's saved events and followed hosts, for the fan side (mounted in src/app/(fan)/_layout.tsx).
 * A store per account (src/fan/member/member-store.ts): made when an account signs in, dropped (and its requests
 * cancelled) on sign-out or another account, so nothing of one account's shows for another. It reads the ids on
 * sign-in, and again when the app comes back to the front (at most once a minute). A settled save or follow is said
 * once, here ("Saved", "Following {host}"), however many of its buttons are on screen. One that fails is undone and
 * said in an alert; a 401 re-checks the session first (the app never signs out on a session that might still be
 * good); a 403 offers to send the code, a confirmed 401 to sign in; one alert at a time. Signed out, Save and Follow
 * open the sign-in prompt, and the save or follow is done once the fan signs in from it, by email or with Apple or
 * Google (dropped if they back out of the account screens, cancel Apple's or Google's sheet, close the prompt while
 * it signs in, sign out, or another account signs in); with a stored session that can't be refreshed
 * (offline) they say so instead.
 */
export function MemberProvider({ children, calls: givenCalls }: { children: ReactNode; calls?: (api: ApiClient) => MemberCalls }) {
  const router = useRouter();
  const { state, recheckSession, resendSignUpCode } = useAuth();
  const api = useApiClient();
  const account = state.status === "signed-in" ? state.userId : null;
  const email = state.status === "signed-in" ? state.email : undefined;
  const makeCalls = givenCalls ?? memberCalls;
  // A store per account (and API client): nothing of one account's ever shows for another.
  const store = useMemo(() => (api && account ? new MemberStore(makeCalls(api)) : null), [api, account, makeCalls]);

  // The latest session check, address and router, for failures and refused reads (a ref: the store isn't remade).
  const latest = useRef({ recheckSession, resendSignUpCode, email, router, status: state.status });
  useEffect(() => {
    latest.current = { recheckSession, resendSignUpCode, email, router, status: state.status };
  }, [recheckSession, resendSignUpCode, email, router, state.status]);

  // Hosts' names by id, from Follow's taps: said once a follow settles.
  const names = useRef(new Map<string, string>());
  // The save or follow a signed-out fan asked for (SignInPrompt), done once they've signed in.
  const pendingAction = useRef<PendingAction | null>(null);

  // One alert at a time: failures that land while one is up (several taps offline) aren't stacked on it.
  const alerts = useRef(new AlertGate());
  // "Send code": emails a code to the account's address and opens the code screen, or says it couldn't.
  const sendCode = useCallback(async (address: string) => {
    try {
      await latest.current.resendSignUpCode(address);
      latest.current.router.push({ pathname: CONFIRM_EMAIL_ROUTE, params: { email: address, confirming: "1" } });
    } catch (error) {
      alerts.current.show("Couldn’t send the code", resendSignUpCodeErrorCopy(error).message);
    }
  }, []);
  const askToConfirmEmail = useCallback(
    (title: string) => {
      const address = latest.current.email;
      alerts.current.show(title, CONFIRM_EMAIL_MESSAGE, address ? { text: "Send code", onPress: () => void sendCode(address) } : undefined);
    },
    [sendCode],
  );
  useEffect(() => {
    if (!store) return;
    const stopFailures = store.onFailure((failure) => {
      const address = latest.current.email;
      void tellFailure(failure, {
        recheckSession: () => latest.current.recheckSession(),
        alerts: alerts.current,
        sendCode: address ? () => void sendCode(address) : undefined,
        signIn: () => {
          // The session is over: signing in again does what was asked (a save or follow, not a removal).
          pendingAction.current = failure.on ? { kind: failure.action, id: failure.id, name: names.current.get(failure.id), account: null } : null;
          latest.current.router.push(FAN_SIGN_IN);
        },
      });
    });
    // Said once per settled toggle, whatever's on screen (two Saves for one event, a host's Follow twice).
    const stopSettled = store.onSettled(({ action, id, asked, on }) => {
      if (asked === on) announceQueued(settledWords(action, on, action === "follow" ? names.current.get(id) : undefined));
    });
    return () => {
      stopFailures();
      stopSettled();
    };
  }, [store, sendCode]);

  useEffect(() => {
    if (!store) return;
    // A read refused with a 401: the session is checked (it ends only if it's really over). Any other failed read
    // keeps what's shown, and the next return to the app reads again.
    const onReadFailure = (error: unknown) => {
      if (error instanceof MemberError && error.kind === "signed-out") void latest.current.recheckSession().catch(() => undefined);
    };
    store.start();
    store.refresh().catch(onReadFailure);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") store.refreshIfStale().catch(onReadFailure);
    });
    return () => {
      subscription.remove();
      store.stop();
    };
  }, [store]);

  // The account's own host, so its Follow can be hidden (you can't follow yourself). Read once per sign-in; a failed
  // read leaves Follow shown, and the API's 400 says it.
  const [own, setOwn] = useState<{ store: MemberStore; organiserId: string } | null>(null);
  useEffect(() => {
    if (!store || !api) return;
    const controller = new AbortController();
    getMyOrganiser(api, controller.signal).then(
      (record) => {
        if (!controller.signal.aborted && record && typeof record.organiserId === "string") setOwn({ store, organiserId: record.organiserId });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [store, api]);
  const ownOrganiserId = own && own.store === store ? own.organiserId : null;

  const snapshot = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? emptySnapshot);

  // The pending save or follow: kept for the account that signs in next, done once its ids are read (or their read
  // failed: PUT and POST are idempotent), only if it isn't already so, and said. Dropped on a sign-out or another
  // account first. Another screen's action runs as soon as the account has signed in.
  useEffect(() => {
    const wanted = pendingAction.current;
    if (!wanted) return;
    if (wanted.account === null) {
      if (!account) return;
      pendingAction.current = { ...wanted, account };
    } else if (wanted.account !== account) {
      // Offline or still loading: the same account may come back. Signed out, or another account: dropped.
      if (account || state.status === "signed-out") pendingAction.current = null;
      return;
    }
    if (wanted.kind === "run") {
      pendingAction.current = null;
      wanted.run();
      return;
    }
    if (!store || !(snapshot.loaded || snapshot.readFailed)) return;
    pendingAction.current = null;
    if (store.isOn(wanted.kind, wanted.id)) announceQueued(settledWords(wanted.kind, true, wanted.name));
    else store.toggle(wanted.kind, wanted.id);
  }, [account, state.status, store, snapshot]);

  // The account screens open now: when the last closes without a sign-in, the pending save or follow is dropped.
  // Checked a moment later, so a screen that remounts at once (React's strict mode) isn't taken as backing out.
  const accountScreens = useRef(0);
  const flow = useMemo<AccountFlow>(
    () => ({
      enter: () => {
        accountScreens.current += 1;
        return () => {
          accountScreens.current -= 1;
          queueMicrotask(() => {
            if (accountScreens.current === 0 && pendingAction.current?.account === null && latest.current.status !== "signed-in") {
              pendingAction.current = null;
            }
          });
        };
      },
    }),
    [],
  );

  const [prompt, setPrompt] = useState<{
    visible: boolean;
    reason: MemberReason;
    opener?: RefObject<HostInstance | null>;
    /** What to do once signed in: a save or follow of this id, or another screen's action. */
    target?: PromptTarget;
  }>({ visible: false, reason: "save" });
  // The Continue with Apple or Google taps from the prompt that are under way (one tap object each, from
  // ProviderButtons): what each recorded, and whether the prompt has been closed since (its error line has gone with
  // it). Several at once only when the prompt was closed and opened again while one still signed in (the newer tap
  // then ends at once as "cancelled": one sign-in at a time). Emptied when the fan leaves the prompt for Sign in or
  // Create an account (that flow is theirs now).
  const providerTaps = useRef(new Map<ProviderTap, { pending: PendingAction | null; closed: boolean }>());
  /** Drops the pending action if it's still the one a provider tap recorded (its account may have been noted since). */
  const dropTapPending = useCallback((recorded: PendingAction | null) => {
    const current = pendingAction.current;
    if (recorded && current && sameTarget(current, recorded)) pendingAction.current = null;
  }, []);
  const closePrompt = useCallback(() => {
    // Closed while it signs in: the sign-in still completes and is said, but what the prompt was opened for isn't
    // done (doing it anyway is the spec's open proposal 6, §8).
    for (const tap of providerTaps.current.values()) {
      dropTapPending(tap.pending);
      tap.closed = true;
    }
    setPrompt((current) => ({ ...current, visible: false }));
  }, [dropTapPending]);
  // Continue with Apple or Google, from the prompt: what it was opened for is kept, to do once signed in. The sheet
  // stays open (busy) under the provider's own.
  const startProvider = useCallback(
    (tap: ProviderTap) => {
      const pending = prompt.target ? { ...prompt.target, account: null } : null;
      pendingAction.current = pending;
      providerTaps.current.set(tap, { pending, closed: false });
    },
    [prompt.target],
  );
  // Signed in: the sheet closes (focus back to the Save or Follow; also a sheet opened again since), it's said, then
  // the pending action runs once (the effect above). Cancelled or failed: the sheet stays and the pending action is
  // dropped; a new tap records it again. A failure is said in the sheet, or in an alert when the sheet was closed
  // after the tap (true: the sheet's own line stays empty). Another sign-in won: the sheet closes and nothing is done.
  // Left for Sign in or Create an account meanwhile: nothing here (those screens close on a sign-in and say it).
  const settleProvider = useCallback(
    (tap: ProviderTap, outcome: ProviderOutcome, error?: string): boolean => {
      const record = providerTaps.current.get(tap);
      if (!record) return false;
      providerTaps.current.delete(tap);
      if (outcome === "signed-in") {
        setPrompt((current) => ({ ...current, visible: false }));
        announceQueued(SIGNED_IN_ANNOUNCEMENT);
        return false;
      }
      dropTapPending(record.pending);
      if (outcome === "already-signed-in") setPrompt((current) => ({ ...current, visible: false }));
      if (outcome === "failed" && record.closed && error) {
        alerts.current.show(PROVIDER_FAILED_TITLE, error);
        return true;
      }
      return false;
    },
    [dropTapPending],
  );
  // Sign in or Create an account: what the prompt was opened for is kept, to do once signed in. The sheet closes
  // without handing focus back to its opener (the account screen takes it).
  const leavePromptFor = useCallback(
    (route: typeof FAN_SIGN_IN | typeof FAN_SIGN_UP) => {
      // A provider sign-in still under way is no longer the prompt's: its outcome changes nothing here.
      providerTaps.current.clear();
      pendingAction.current = prompt.target ? { ...prompt.target, account: null } : null;
      setPrompt((current) => ({ ...current, visible: false, opener: undefined }));
      router.push(route);
    },
    [prompt.target, router],
  );

  const signedIn = store !== null;
  const status: MemberStatus = signedIn ? "signed-in" : state.status === "signed-out" ? "signed-out" : state.status === "offline" ? "offline" : "loading";
  const ask = useCallback(
    (reason: MemberReason, opener?: RefObject<HostInstance | null>, target?: PromptTarget) => {
      if (status === "signed-in") return true;
      // Only a fan who is really signed out is asked to sign in. A stored session that couldn't be refreshed
      // (offline) says so; one still loading ignores the tap (the buttons show busy).
      if (status === "signed-out") setPrompt({ visible: true, reason, opener, target });
      else if (status === "offline") alerts.current.show(OFFLINE_TITLE, OFFLINE_MESSAGE);
      return false;
    },
    [status],
  );
  const requireMember = useCallback(
    (reason: MemberReason, opener?: RefObject<HostInstance | null>, afterSignIn?: () => void) =>
      ask(reason, opener, afterSignIn ? { kind: "run", run: afterSignIn } : undefined),
    [ask],
  );

  const refresh = useCallback(() => {
    store?.refresh().catch((error: unknown) => {
      if (error instanceof MemberError && error.kind === "signed-out") void latest.current.recheckSession().catch(() => undefined);
    });
  }, [store]);
  const markSaved = useCallback((eventIds: readonly string[]) => store?.markSaved(eventIds), [store]);

  const value = useMemo<MemberContextValue>(
    () => ({
      signedIn,
      status,
      loaded: snapshot.loaded,
      readFailed: snapshot.readFailed,
      ownOrganiserId,
      counts: signedIn && snapshot.loaded ? { saved: snapshot.saved.size, following: snapshot.following.size } : null,
      refresh,
      isSaved: (eventId) => snapshot.saved.has(eventId),
      markSaved,
      isFollowing: (organiserId) => snapshot.following.has(organiserId),
      isPending: (action, id) => snapshot.pending.has(`${action}:${id}`),
      toggleSave: (eventId, opener) => {
        if (ask("save", opener, { kind: "save", id: eventId })) store?.toggle("save", eventId);
      },
      toggleFollow: (organiserId, opener, hostName) => {
        if (hostName) names.current.set(organiserId, hostName);
        if (ask("follow", opener, { kind: "follow", id: organiserId, name: hostName })) store?.toggle("follow", organiserId);
      },
      requireMember,
      askToConfirmEmail,
    }),
    [signedIn, status, snapshot, store, ask, requireMember, askToConfirmEmail, ownOrganiserId, refresh, markSaved],
  );

  return (
    <AccountFlowContext.Provider value={flow}>
      <MemberContext.Provider value={value}>
        {children}
        <SignInPrompt
          visible={prompt.visible}
          reason={prompt.reason}
          onSignIn={() => leavePromptFor(FAN_SIGN_IN)}
          onSignUp={() => leavePromptFor(FAN_SIGN_UP)}
          onProviderStart={startProvider}
          onProviderSettled={settleProvider}
          onClose={closePrompt}
          returnFocusTo={prompt.opener}
        />
      </MemberContext.Provider>
    </AccountFlowContext.Provider>
  );
}

/** An alert's action beside Cancel ("Send code", "Sign in"). */
interface AlertAction {
  text: string;
  onPress: () => void;
}

/** Shows an alert unless one of its own is still up (then the new one is dropped, not stacked). */
class AlertGate {
  private open = false;

  /** OK only, or Cancel and `action`. */
  show(title: string, message: string, action?: AlertAction): void {
    if (this.open) return;
    this.open = true;
    const close = () => {
      this.open = false;
    };
    const buttons = action
      ? [
          { text: "Cancel", style: "cancel" as const, onPress: close },
          {
            text: action.text,
            onPress: () => {
              close();
              action.onPress();
            },
          },
        ]
      : [{ text: "OK", onPress: close }];
    Alert.alert(title, message, buttons, { onDismiss: close });
  }
}

interface FailureTelling {
  recheckSession: () => Promise<SessionCheck>;
  alerts: AlertGate;
  /** Emails a code and opens the code screen (a 403); undefined without the account's address. */
  sendCode?: () => void;
  /** Opens the fan sign-in (a 401 whose session is over). */
  signIn: () => void;
}

/**
 * Says an undone save or follow (an alert, which screen readers say too). A 401 checks the session first. A 403
 * offers "Send code", a 401 whose session is over "Sign in"; anything else is OK only.
 */
async function tellFailure(failure: MemberFailure, { recheckSession, alerts, sendCode, signIn }: FailureTelling): Promise<void> {
  let signedOut = false;
  if (failure.error.kind === "signed-out") {
    signedOut = (await recheckSession().catch(() => "offline" as const)) === "signed-out";
  }
  const words = failureWords(failure.action, failure.on, failure.error.kind, failure.error.message, signedOut);
  const action =
    failure.error.kind === "unverified" && sendCode
      ? { text: "Send code", onPress: sendCode }
      : signedOut
        ? { text: "Sign in", onPress: signIn }
        : undefined;
  alerts.show(words.title, words.message, action);
}

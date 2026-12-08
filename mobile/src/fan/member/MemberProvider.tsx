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
import { useAuth, type SessionCheck } from "~/auth/AuthProvider";
import { MemberStore, type MemberCalls, type MemberFailure, type MemberSnapshot } from "./member-store";
import { failureWords, type MemberReason } from "./member-words";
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

export interface MemberContextValue {
  /** A fan account is signed in (the door's sign-in is the same account). */
  signedIn: boolean;
  status: MemberStatus;
  /** The saved and followed ids have been read since the account signed in (until then, Save and Follow are busy). */
  loaded: boolean;
  /** The account's own host's id (GET /organisers/me, any status), once read; null signed out, unread or none. */
  ownOrganiserId: string | null;
  /** Reads the saved and followed ids again (a pull to refresh). Never rejects. */
  refresh(): void;
  isSaved(eventId: string): boolean;
  /** Saves or unsaves, shown at once; signed out, it opens the sign-in prompt instead. Ignored while one is out. */
  toggleSave(eventId: string, opener?: RefObject<HostInstance | null>): void;
  isFollowing(organiserId: string): boolean;
  /** Follows or unfollows, as toggleSave. */
  toggleFollow(organiserId: string, opener?: RefObject<HostInstance | null>): void;
  /** A save or follow for this id is out (for a button's busy state). */
  isPending(action: MemberReason, id: string): boolean;
  /**
   * True when signed in. Otherwise false: signed out, it opens the sign-in prompt ("Sign in to save events" /
   * "… follow hosts"; `opener` gets focus back when it closes); offline, it says so; loading, nothing.
   */
  requireMember(reason: MemberReason, opener?: RefObject<HostInstance | null>): boolean;
}

const MemberContext = createContext<MemberContextValue | null>(null);

export function useMember(): MemberContextValue {
  const value = useContext(MemberContext);
  if (!value) throw new Error("useMember is used outside MemberProvider.");
  return value;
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

const EMPTY: MemberSnapshot = { saved: new Set(), following: new Set(), pending: new Set(), loaded: false };
const noSubscribe = () => () => undefined;
const emptySnapshot = () => EMPTY;

/**
 * The signed-in account's saved events and followed hosts, for the fan side (mounted in src/app/(fan)/_layout.tsx).
 * A store per account (src/fan/member/member-store.ts): made when an account signs in, dropped (and its requests
 * cancelled) on sign-out or another account, so nothing of one account's shows for another. It reads the ids on
 * sign-in, and again when the app comes back to the front (at most once a minute). A save or follow that fails is
 * undone and said in an alert; a 401 re-checks the session first (the app never signs out on a session that might
 * still be good); one alert at a time. Signed out, Save and Follow open the sign-in prompt; with a stored session
 * that can't be refreshed (offline) they say so instead.
 */
export function MemberProvider({ children, calls: givenCalls }: { children: ReactNode; calls?: (api: ApiClient) => MemberCalls }) {
  const router = useRouter();
  const { state, recheckSession } = useAuth();
  const api = useApiClient();
  const account = state.status === "signed-in" ? state.userId : null;
  const makeCalls = givenCalls ?? memberCalls;
  // A store per account (and API client): nothing of one account's ever shows for another.
  const store = useMemo(() => (api && account ? new MemberStore(makeCalls(api)) : null), [api, account, makeCalls]);

  // The latest session check, for failures and refused reads (a ref: the store isn't remade for it).
  const recheck = useRef(recheckSession);
  useEffect(() => {
    recheck.current = recheckSession;
  }, [recheckSession]);

  // One alert at a time: failures that land while one is up (several taps offline) aren't stacked on it.
  const alerts = useRef(new AlertGate());
  useEffect(() => {
    if (!store) return;
    return store.onFailure((failure) => void tellFailure(failure, () => recheck.current(), alerts.current));
  }, [store]);

  useEffect(() => {
    if (!store) return;
    // A read refused with a 401: the session is checked (it ends only if it's really over). Any other failed read
    // keeps what's shown, and the next return to the app reads again.
    const onReadFailure = (error: unknown) => {
      if (error instanceof MemberError && error.kind === "signed-out") void recheck.current().catch(() => undefined);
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

  const [prompt, setPrompt] = useState<{ visible: boolean; reason: MemberReason; opener?: RefObject<HostInstance | null> }>({
    visible: false,
    reason: "save",
  });
  const closePrompt = useCallback(() => setPrompt((current) => ({ ...current, visible: false })), []);
  const signIn = useCallback(() => {
    closePrompt();
    router.push(FAN_SIGN_IN);
  }, [closePrompt, router]);

  const signedIn = store !== null;
  const status: MemberStatus = signedIn ? "signed-in" : state.status === "signed-out" ? "signed-out" : state.status === "offline" ? "offline" : "loading";
  const requireMember = useCallback(
    (reason: MemberReason, opener?: RefObject<HostInstance | null>) => {
      if (status === "signed-in") return true;
      // Only a fan who is really signed out is asked to sign in. A stored session that couldn't be refreshed
      // (offline) says so; one still loading ignores the tap (the buttons show busy).
      if (status === "signed-out") setPrompt({ visible: true, reason, opener });
      else if (status === "offline") alerts.current.show(OFFLINE_TITLE, OFFLINE_MESSAGE);
      return false;
    },
    [status],
  );

  const value = useMemo<MemberContextValue>(
    () => ({
      signedIn,
      status,
      loaded: snapshot.loaded,
      ownOrganiserId,
      refresh: () => {
        store?.refresh().catch((error: unknown) => {
          if (error instanceof MemberError && error.kind === "signed-out") void recheck.current().catch(() => undefined);
        });
      },
      isSaved: (eventId) => snapshot.saved.has(eventId),
      isFollowing: (organiserId) => snapshot.following.has(organiserId),
      isPending: (action, id) => snapshot.pending.has(`${action}:${id}`),
      toggleSave: (eventId, opener) => {
        if (requireMember("save", opener)) store?.toggle("save", eventId);
      },
      toggleFollow: (organiserId, opener) => {
        if (requireMember("follow", opener)) store?.toggle("follow", organiserId);
      },
      requireMember,
    }),
    [signedIn, status, snapshot, store, requireMember, ownOrganiserId],
  );

  return (
    <MemberContext.Provider value={value}>
      {children}
      <SignInPrompt visible={prompt.visible} reason={prompt.reason} onSignIn={signIn} onClose={closePrompt} returnFocusTo={prompt.opener} />
    </MemberContext.Provider>
  );
}

/** Shows an alert unless one of its own is still up (then the new one is dropped, not stacked). */
class AlertGate {
  private open = false;

  show(title: string, message: string): void {
    if (this.open) return;
    this.open = true;
    const close = () => {
      this.open = false;
    };
    Alert.alert(title, message, [{ text: "OK", onPress: close }], { onDismiss: close });
  }
}

/** Says an undone save or follow (an alert, which screen readers say too). A 401 checks the session first. */
async function tellFailure(failure: MemberFailure, recheckSession: () => Promise<SessionCheck>, alerts: AlertGate): Promise<void> {
  let signedOut = false;
  if (failure.error.kind === "signed-out") {
    signedOut = (await recheckSession().catch(() => "offline" as const)) === "signed-out";
  }
  const words = failureWords(failure.action, failure.on, failure.error.kind, failure.error.message, signedOut);
  alerts.show(words.title, words.message);
}

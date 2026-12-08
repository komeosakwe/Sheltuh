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
import { followOrganiser, getFollowingIds, getSavedIds, MemberError, saveEvent, unfollowOrganiser, unsaveEvent } from "~/api/member";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { MemberStore, type MemberCalls, type MemberFailure, type MemberSnapshot } from "./member-store";
import { failureWords, type MemberReason } from "./member-words";
import { SignInPrompt } from "./SignInPrompt";

/** Where the prompt's Sign in goes: the fan side's own sign-in, which comes back to where the fan was. */
export const FAN_SIGN_IN = "/account/sign-in";

export interface MemberContextValue {
  /** A fan account is signed in (the door's sign-in is the same account). */
  signedIn: boolean;
  isSaved(eventId: string): boolean;
  /** Saves or unsaves, shown at once; signed out, it opens the sign-in prompt instead. Ignored while one is out. */
  toggleSave(eventId: string, opener?: RefObject<HostInstance | null>): void;
  isFollowing(organiserId: string): boolean;
  /** Follows or unfollows, as toggleSave. */
  toggleFollow(organiserId: string, opener?: RefObject<HostInstance | null>): void;
  /** A save or follow for this id is out (for a button's busy state). */
  isPending(action: MemberReason, id: string): boolean;
  /**
   * True when signed in; otherwise opens the sign-in prompt ("Sign in to save events" / "… follow hosts") and
   * returns false. `opener` gets focus back when the prompt closes.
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
 * still be good). Signed out, Save and Follow open the sign-in prompt.
 */
export function MemberProvider({ children, calls: givenCalls }: { children: ReactNode; calls?: (api: ApiClient) => MemberCalls }) {
  const router = useRouter();
  const { state, recheckSession } = useAuth();
  const api = useApiClient();
  const account = state.status === "signed-in" ? state.userId : null;
  const makeCalls = givenCalls ?? memberCalls;
  // A store per account (and API client): nothing of one account's ever shows for another.
  const store = useMemo(() => (api && account ? new MemberStore(makeCalls(api)) : null), [api, account, makeCalls]);

  // Failures are said with the latest session check (set apart from the store, so it isn't remade for it).
  useEffect(() => {
    if (!store) return;
    return store.onFailure((failure) => void tellFailure(failure, recheckSession));
  }, [store, recheckSession]);
  const recheck = useRef(recheckSession);
  useEffect(() => {
    recheck.current = recheckSession;
  }, [recheckSession]);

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
  const requireMember = useCallback(
    (reason: MemberReason, opener?: RefObject<HostInstance | null>) => {
      if (signedIn) return true;
      setPrompt({ visible: true, reason, opener });
      return false;
    },
    [signedIn],
  );

  const value = useMemo<MemberContextValue>(
    () => ({
      signedIn,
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
    [signedIn, snapshot, store, requireMember],
  );

  return (
    <MemberContext.Provider value={value}>
      {children}
      <SignInPrompt visible={prompt.visible} reason={prompt.reason} onSignIn={signIn} onClose={closePrompt} returnFocusTo={prompt.opener} />
    </MemberContext.Provider>
  );
}

/** Says an undone save or follow (an alert, which screen readers say too). A 401 checks the session first. */
async function tellFailure(failure: MemberFailure, recheckSession: () => Promise<"signed-in" | "signed-out" | "offline">): Promise<void> {
  let signedOut = false;
  if (failure.error.kind === "signed-out") {
    signedOut = (await recheckSession().catch(() => "offline" as const)) === "signed-out";
  }
  const words = failureWords(failure.action, failure.on, failure.error.kind, failure.error.message, signedOut);
  Alert.alert(words.title, words.message);
}

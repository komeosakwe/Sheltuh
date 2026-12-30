import { useNavigation } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, BackHandler } from "react-native";
import { AccountDeletionError, deleteAccount } from "~/api/account";
import { OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import { providerReauthErrorCopy } from "~/auth/auth-errors";
import { CleanupFailedError, useAuth, type AccountCheck, type Reauthentication } from "~/auth/AuthProvider";
import { wipeDeviceAccountData } from "~/door/sign-out";
import { RECENT_SIGN_IN_MINUTES, type AccountDeletionState } from "~/shared";
import { announceQueued } from "~/ui/announce";
import {
  accountProviders,
  ADMIN_REFUSED,
  CONFIRM_REFUSED,
  CONFIRMED_ANNOUNCEMENT,
  DELETE_QUESTION,
  DELETING_ANNOUNCEMENT,
  deleteFailureLine,
  HOST_REFUSED,
  SUPPORT_BODY,
  SUPPORT_DELETES,
  MAYBE_DELETED,
  NOT_DELETED,
  staleLine,
  unclearLine,
  UNSURE_CONFIRM,
  type ConfirmMethod,
} from "./words";

/** Deleted: kept once it's happened, whatever the auth state does next. */
export interface Deleted {
  /**
   * The account had Apple: `asked`, Apple's code went with the deletion (the API asks Apple to revoke it after
   * answering, so whether Apple did can't be told); `not-asked`, it didn't (deleted another way).
   */
  apple: "asked" | "not-asked" | null;
  /** Signed out, but this phone couldn't clear all its saved data. */
  cleanupFailed: boolean;
}

/** Why step 5 is back, said above its intro: a 403 or the minutes ran out, a refused confirmation (401), the app left,
 * or no clear answer to a deletion whose confirmation can't be used again. */
export type ConfirmNotice = "stale" | "refused" | "left" | "unsure";

/** The steps' state for one account (`account`: whose; another account starts afresh). */
export interface Flow {
  account: string | null;
  /** Confirmed it's you (a re-authentication is held): step 6. */
  confirmed: boolean;
  /** Step 5 again, and why. */
  notice: ConfirmNotice | null;
  /** A deletion was refused because the account hosts: host mode says why. */
  hostRefused: boolean;
  /** A host request was refused because the account doesn't host any more: delete mode says so. */
  hostGone: boolean;
  /** The Apple path failed and the person chose their password instead (step 5 replaces 6A). */
  passwordInstead: boolean;
  /** The deletion's error line. */
  error: string | null;
  /**
   * The last deletion got no clear answer (MAYBE_DELETED), so the account may be gone: a provider's sheet isn't
   * opened again before Supabase Auth is asked (a sign-in for a deleted account would make a new one).
   * `appleCodeSent`: that deletion carried Apple's code.
   */
  maybeDeleted: { appleCodeSent: boolean } | null;
}

function freshFlow(account: string | null): Flow {
  return { account, confirmed: false, notice: null, hostRefused: false, hostGone: false, passwordInstead: false, error: null, maybeDeleted: null };
}

export type FocusTarget = "title" | "confirm" | "mode" | "delete" | "notice";

/** Where focus goes once a step change has rendered, and what's said after (a new object per request). */
export interface FocusRequest {
  target: FocusTarget;
  say?: string;
}

/** Whether a provider's sheet may open (ConfirmStep's Google, the Apple path); `error`: why not, under its button. */
export type ProviderGate = { go: true } | { go: false; error?: string };

/** Where the person's re-authentication came from, for what a failed deletion does with it. */
interface HeldReauth {
  reauth: Reauthentication;
  /** Apple's code is single use: a failed deletion ends it, and the next try opens Apple's sheet again. */
  apple: boolean;
}

interface Options {
  api: ApiClient | null;
  /** The signed-in account (null: none). */
  userId: string | null;
  email: string;
  providers: readonly string[] | undefined;
  /** Reads the account's deletion state again (useAccountDeletion's reload). */
  reload: () => Promise<AccountDeletionState | null>;
  /** Supabase refused the session (it's been ended): the screen shows signed out, saying so. */
  onSignedOut: () => void;
  /** Moves focus once the step it changed to has rendered. */
  requestFocus: (request: FocusRequest) => void;
}

/**
 * The delete screen's deletion (docs/design/account-deletion.md §5.6 steps 5 to 6A): the held re-authentication (a
 * throwaway session), the Alert, DELETE /api/me, and what each answer does. The screen renders `flow`, `deleting` and
 * `deleted`, and calls the actions.
 *
 * - A re-authentication is held until the deletion uses it. It's ended when the person leaves, the account changes,
 *   the app goes to the background, its RECENT_SIGN_IN_MINUTES are up (either during a deletion: once it's over, if
 *   the account is still there), or the deletion is refused for good. A deletion is never sent for an account (or
 *   with a confirmation) other than the one it was asked for.
 * - A deletion without a clear answer (none, or a 401) is never taken as one: Supabase Auth is asked about the
 *   account with the token that sent it (AccountCheck), and only its "no such user" is a deletion. After one that
 *   can't tell, a provider's sheet waits for that answer.
 * - Back (the header's, Android's, the iOS swipe) does nothing while it deletes.
 */
export function useDeleteFlow({ api, userId, email, providers, reload, onSignedOut, requestFocus }: Options) {
  const auth = useAuth();
  const navigation = useNavigation();

  // The steps' state, for one account: another account (or none) starts afresh, so coming back to an account never
  // finds it confirmed (its re-authentication was ended with the change).
  const [flowState, setFlowState] = useState<Flow>(() => freshFlow(userId));
  if (flowState.account !== userId) setFlowState(freshFlow(userId));
  const flow = flowState.account === userId ? flowState : freshFlow(userId);
  const setFlow = useCallback(
    (patch: Partial<Omit<Flow, "account">>) =>
      setFlowState((previous) => ({ ...(previous.account === userId ? previous : freshFlow(userId)), ...patch })),
    [userId],
  );
  const setDeleteError = useCallback((error: string | null) => setFlow({ error }), [setFlow]);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const held = useRef<HeldReauth | null>(null);
  const deletingNow = useRef(false);
  const mounted = useRef(true);
  // The signed-in account now, for a deletion asked for before a change (its Alert was open).
  const currentUser = useRef(userId);
  // The background or the minutes ended the confirmation mid-deletion: applied once it's over (if not deleted).
  const pendingEnd = useRef<ConfirmNotice | null>(null);

  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  /** Ends the held re-authentication (its throwaway session), if there is one. */
  const dropReauth = useCallback(() => {
    const current = held.current;
    held.current = null;
    if (current) void current.reauth.end();
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Leaving mid-deletion: the deletion's own ending deals with it (its token may still be in use).
      if (!deletingNow.current) dropReauth();
    };
  }, [dropReauth]);

  // Another account (or none): a re-authentication of the last one is no use.
  useEffect(() => {
    if (!deletingNow.current) dropReauth();
  }, [userId, dropReauth]);

  /** Ends a held confirmation (step 5 again, saying why); mid-deletion, once the deletion is over. */
  const endConfirmation = useCallback(
    (why: ConfirmNotice) => {
      if (!held.current) return;
      if (deletingNow.current) {
        pendingEnd.current = why;
        return;
      }
      dropReauth();
      setFlow({ confirmed: false, notice: why, error: null });
    },
    [dropReauth, setFlow],
  );

  // A held confirmation ends when the app goes to the background (whoever has the phone next isn't confirmed), and
  // once its minutes are up (the deletion would be refused anyway).
  const { confirmed } = flow;
  useEffect(() => {
    if (!confirmed) return;
    const timer = setTimeout(() => endConfirmation("stale"), RECENT_SIGN_IN_MINUTES * 60_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") endConfirmation("left");
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [confirmed, endConfirmation]);

  // Only when it changes: setting an option renders the navigator, which hands out a new `navigation`, so setting it
  // again for each one never ends (Expo Router 58.1). The swipe is on until then, as the stack has it.
  const swipeOff = useRef(false);
  useEffect(() => {
    if (swipeOff.current === deleting) return;
    swipeOff.current = deleting;
    navigation.setOptions({ gestureEnabled: !deleting });
  }, [deleting, navigation]);

  useEffect(() => {
    if (!deleting) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [deleting]);

  /**
   * Deleted (a 204, or Supabase Auth says the account is gone): signed out here with this phone's wipe, which runs
   * whatever Supabase's sign-out does (`accountDeleted`), so the deleted account is never shown signed in again.
   */
  const finishDeleted = useCallback(
    async (appleCodeSent: boolean) => {
      // The account and its sessions are gone: the re-authentication goes with them (nothing to end).
      held.current = null;
      pendingEnd.current = null;
      const hadApple = accountProviders(providers).includes("apple");
      const shown: Deleted = { apple: !hadApple ? null : appleCodeSent ? "asked" : "not-asked", cleanupFailed: false };
      setDeleted(shown);
      try {
        await auth.signOut({ alsoWipe: wipeDeviceAccountData, accountDeleted: true });
      } catch (error) {
        // Only a failed wipe is said: nothing else changes what's shown (the account is gone either way).
        if (error instanceof CleanupFailedError && mounted.current) setDeleted({ ...shown, cleanupFailed: true });
      }
    },
    [auth, providers],
  );

  /** Step 5 again, saying why (focus to its heading, then the line); on the Apple path, its error line. */
  const confirmAgain = useCallback(
    (why: "stale" | "refused" | "unsure", method: ConfirmMethod, status = 0) => {
      if (method.kind === "apple") {
        setFlow({ confirmed: false, error: why === "unsure" ? unclearLine(status) : NOT_DELETED });
        return;
      }
      setFlow({ confirmed: false, notice: why, error: null });
      const say = why === "stale" ? staleLine({ google: method.kind === "confirm" && method.google }) : why === "unsure" ? UNSURE_CONFIRM : CONFIRM_REFUSED;
      requestFocus({ target: "confirm", say });
    },
    [requestFocus, setFlow],
  );

  /**
   * After no clear answer (none, or a 5xx) or a 401: what Supabase Auth says about the account, asked with the token that sent the deletion
   * (the held re-authentication's, else the app's). Only "no such user" is a deletion.
   */
  const unclear = useCallback(
    async (failure: AccountDeletionError, sender: Reauthentication | undefined, method: ConfirmMethod, appleCodeSent: boolean) => {
      const noAnswer = failure.kind === "no-answer";
      const check: AccountCheck = sender ? await sender.checkAccount() : await auth.checkAccount();
      if (check === "deleted") {
        await finishDeleted(appleCodeSent);
        return;
      }
      // Apple's code is spent; leaving (mid-deletion) ends any re-authentication too.
      if (held.current?.apple || !mounted.current) dropReauth();
      if (check === "unknown" || (check === "exists" && noAnswer)) {
        // No answer either, or still there just now with the deletion perhaps still going through.
        setFlow({ error: noAnswer ? unclearLine(failure.status) : MAYBE_DELETED, maybeDeleted: { appleCodeSent } });
        return;
      }
      dropReauth();
      if (check === "exists") {
        // A 401 while the session is good: the confirmation was refused.
        confirmAgain("refused", method);
        return;
      }
      // The session that sent it was refused: it's over, which isn't a deletion. The app's own (ended by
      // checkAccount when it was the sender) may still be good, and then it's step 5 again.
      const session = sender ? await auth.recheckSession() : "signed-out";
      if (session === "signed-out") onSignedOut();
      else if (noAnswer) {
        // Still no clear answer to the deletion, which may have gone through (or be going through) all the same.
        setFlow({ maybeDeleted: { appleCodeSent } });
        confirmAgain("unsure", method, failure.status);
      } else if (session === "signed-in") confirmAgain("refused", method);
      else setDeleteError(NOT_DELETED);
    },
    [auth, confirmAgain, dropReauth, finishDeleted, onSignedOut, setDeleteError, setFlow],
  );

  /** A deletion that didn't happen (or may have): what it said, and what's done with the re-authentication. */
  const refused = useCallback(
    async (error: unknown, sender: Reauthentication | undefined, method: ConfirmMethod, appleCodeSent: boolean) => {
      const failure = error instanceof AccountDeletionError ? error : new AccountDeletionError("no-answer", String(error), 0);
      if (failure.kind === "no-answer" || failure.kind === "signed-out") {
        // Asked before anything is ended: ending the throwaway session would make its token useless for the check.
        await unclear(failure, sender, method, appleCodeSent);
        return;
      }
      if (held.current?.apple || !mounted.current) dropReauth();
      switch (failure.kind) {
        case "recent-sign-in":
          dropReauth();
          confirmAgain("stale", method);
          return;
        case "host":
        case "admin":
        case "support":
          dropReauth();
          setFlow({ confirmed: false, hostRefused: failure.kind === "host", error: null });
          // Not awaited: the deletion is over, and the reload's own state (loading, then the mode) shows.
          void reload().then((next) => {
            if (next) {
              const say =
                next.mode === "admin" ? ADMIN_REFUSED : next.mode === "host" ? HOST_REFUSED : next.mode === "support" ? SUPPORT_BODY : SUPPORT_DELETES;
              requestFocus({ target: "mode", say });
            }
          });
          return;
        default:
          setDeleteError(deleteFailureLine(failure));
      }
    },
    [confirmAgain, dropReauth, reload, requestFocus, setDeleteError, setFlow, unclear],
  );

  /**
   * DELETE /api/me for `forUser`, with the held re-authentication's session when there is one (else the app's). Not
   * sent when the account changed since it was asked for, or the confirmation it was asked with has gone or isn't
   * this account's (that one is ended, and step 5 is back).
   */
  const runDelete = useCallback(
    async (method: ConfirmMethod, forUser: string, expected: HeldReauth | null) => {
      if (deletingNow.current) return;
      const holding = held.current;
      if (currentUser.current !== forUser || holding !== expected || (holding !== null && holding.reauth.userId !== forUser)) {
        if (holding && holding.reauth.userId !== currentUser.current) dropReauth();
        if (mounted.current && currentUser.current === forUser) setFlow({ confirmed: false, error: null });
        return;
      }
      deletingNow.current = true;
      pendingEnd.current = null;
      setDeleting(true);
      setFlow({ error: null, maybeDeleted: null });
      announceQueued(DELETING_ANNOUNCEMENT);
      const reauth = holding?.reauth;
      const appleAuthorizationCode = reauth?.appleAuthorizationCode;
      try {
        if (!api) throw new AccountDeletionError("failed", OFFLINE_MESSAGE, 0);
        await deleteAccount(api, {
          ...(reauth ? { getToken: () => reauth.getAccessToken() } : {}),
          ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}),
        });
        await finishDeleted(appleAuthorizationCode !== undefined);
      } catch (error) {
        await refused(error, reauth, method, appleAuthorizationCode !== undefined);
      } finally {
        deletingNow.current = false;
        if (mounted.current) setDeleting(false);
        // The background or the minutes came while it deleted: the confirmation ends now (if it's still held, the
        // account is still there).
        const why = pendingEnd.current;
        pendingEnd.current = null;
        if (why && held.current) {
          dropReauth();
          if (mounted.current) setFlow({ confirmed: false, notice: why });
        }
      }
    },
    [api, dropReauth, finishDeleted, refused, setFlow],
  );

  /** Step 6: asks first (Cancel / Delete), then deletes, for the account (and confirmation) it asked about. */
  const askToDelete = (method: ConfirmMethod) => {
    if (deletingNow.current || !userId) return;
    const forUser = userId;
    const expected = held.current;
    Alert.alert(
      DELETE_QUESTION.title,
      DELETE_QUESTION.message,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => void runDelete(method, forUser, expected) },
      ],
      { cancelable: true },
    );
  };

  /**
   * Before a provider's sheet opens again after a deletion that got no clear answer: asks Supabase Auth about the
   * account first (with the app's session). Gone: Deleted; signed out: says so; no answer: the sheet waits.
   */
  const providerGate = async (): Promise<ProviderGate> => {
    const pending = flow.maybeDeleted;
    if (!pending) return { go: true };
    const check = await auth.checkAccount();
    if (check === "deleted") {
      await finishDeleted(pending.appleCodeSent);
      return { go: false };
    }
    if (check === "signed-out") {
      onSignedOut();
      return { go: false };
    }
    if (check === "unknown") return { go: false, error: MAYBE_DELETED };
    setFlow({ maybeDeleted: null });
    return { go: true };
  };

  /** Step 6A: Apple's sheet is the confirmation; its token and code go straight to the deletion. */
  const appleUnderWay = useRef(false);
  const deleteWithApple = async (method: ConfirmMethod) => {
    if (deletingNow.current || appleUnderWay.current || !userId) return;
    const forUser = userId;
    appleUnderWay.current = true;
    let ranDelete = false;
    try {
      const gate = await providerGate();
      if (!gate.go) {
        if (gate.error) setDeleteError(gate.error);
        return;
      }
      setDeleteError(null);
      const result = await auth.reauthenticateWithProvider("apple", {
        // Apple handed back: from here it's deleting (busy, and Back does nothing).
        onToken: () => {
          deletingNow.current = true;
          setDeleting(true);
        },
      });
      // Closed: nothing happened, nothing is said, and iOS gives focus back to the button.
      if (result === "cancelled") return;
      if (!mounted.current || result.userId !== forUser || currentUser.current !== forUser) {
        void result.end();
        return;
      }
      dropReauth();
      const holding: HeldReauth = { reauth: result, apple: true };
      held.current = holding;
      ranDelete = true;
      // runDelete takes the busy state over (it refuses to start while one is under way).
      deletingNow.current = false;
      await runDelete(method, forUser, holding);
    } catch (error) {
      if (mounted.current) setDeleteError(providerReauthErrorCopy(error, "apple", { email }));
    } finally {
      appleUnderWay.current = false;
      // runDelete ends its own busy state; a sheet or exchange that didn't reach it ends it here.
      if (!ranDelete) {
        deletingNow.current = false;
        if (mounted.current) setDeleting(false);
      }
    }
  };

  /** Step 5's confirmation, held for step 6 (only the current account's). */
  const onConfirmed = (reauth: Reauthentication) => {
    dropReauth();
    if (reauth.userId !== currentUser.current) {
      void reauth.end();
      return;
    }
    held.current = { reauth, apple: false };
    setFlow({ notice: null, confirmed: true, error: null });
    requestFocus({ target: "delete", say: CONFIRMED_ANNOUNCEMENT });
  };

  return { flow, setFlow, deleting, deleted, askToDelete, deleteWithApple, onConfirmed, providerGate };
}

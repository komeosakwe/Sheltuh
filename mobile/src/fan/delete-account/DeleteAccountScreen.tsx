import { useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, BackHandler, Linking, Platform, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { AccountDeletionError, deleteAccount } from "~/api/account";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { providerReauthErrorCopy } from "~/auth/auth-errors";
import { CLEANUP_FAILED_MESSAGE, CleanupFailedError, useAuth, type AccountCheck, type Reauthentication } from "~/auth/AuthProvider";
import { useOfferedProviders } from "~/auth/useOfferedProviders";
import { wipeDeviceAccountData } from "~/door/sign-out";
import { FanHeader } from "~/fan/FanHeader";
import {
  deletedWithAccount,
  deletedWithHostAccount,
  DELETED_WITH_ACCOUNT,
  HOST_KEPT_ITEM,
  keptAfterDeletion,
  KEPT_AFTER_DELETION,
  RECENT_SIGN_IN_MINUTES,
  type AccountDeletionRequestState,
  type AccountDeletionState,
} from "~/shared";
import { radius, space } from "~/theme/tokens";
import { usePalette } from "~/theme/palette";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { openSitePage, privacyUrl, siteUrl } from "~/ui/legal";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { ConfirmStep } from "./ConfirmStep";
import { HostSection, type HostRefusal } from "./HostSection";
import { BulletList, ErrorLine, RuledBlock, Section, UpcomingTickets } from "./parts";
import { useAccountDeletion } from "./useAccountDeletion";
import {
  ADMIN_BODY,
  ADMIN_HEADING,
  ADMIN_REFUSED,
  APPLE_CONFIRMS,
  APPLE_FALLBACK_SUPPORT,
  CANT_UNDO,
  CONFIRM_HEADING,
  CONFIRM_REFUSED,
  CONFIRMED_ANNOUNCEMENT,
  confirmMethodFor,
  DELETE_HEADING,
  DELETE_QUESTION,
  DELETED_ANNOUNCEMENT,
  DELETED_APPLE,
  DELETED_APPLE_ASKED,
  DELETED_BODY,
  DELETED_HEADING,
  DELETED_TICKETS,
  DELETED_TITLE,
  DELETING_ANNOUNCEMENT,
  deleteFailureLine,
  FORGOT_HINT,
  HOST_DELETED_HEADING,
  HOST_NO_LONGER,
  HOST_REFUSED,
  KEPT_HEADING,
  LEFT_APP_LINE,
  LOAD_FAILED,
  LOAD_SERVER_FAILED,
  MAYBE_DELETED,
  NO_EMAIL,
  NO_MAIL_APP,
  noMethodLine,
  NOT_DELETED,
  passwordFallback,
  RESET_QUESTION,
  SCREEN_TITLE,
  SIGNED_OUT_BY_SERVER,
  SIGNED_OUT_INTRO,
  staleLine,
  SUPPORT_LINK,
  SUPPORT_MAILTO,
  UNCONFIGURED_LINE,
  USE_PASSWORD_INSTEAD,
  type ConfirmMethod,
} from "./words";

/** Deleted: kept by the screen once it's happened, whatever the auth state does next. */
interface Deleted {
  /**
   * The account had Apple: `asked`, Apple's code went with the deletion (the API asks Apple to revoke it after
   * answering, so whether Apple did can't be told); `not-asked`, it didn't (deleted another way).
   */
  apple: "asked" | "not-asked" | null;
  /** Signed out, but this phone couldn't clear all its saved data. */
  cleanupFailed: boolean;
}

/** Where the person's re-authentication came from, for what a failed deletion does with it. */
interface HeldReauth {
  reauth: Reauthentication;
  /** Apple's code is single use: a failed deletion ends it, and the next try opens Apple's sheet again. */
  apple: boolean;
}

/** Why step 5 is back, said above its intro: a 403, a refused confirmation (401), or the app left with one held. */
type ConfirmNotice = "stale" | "refused" | "left";

/** The steps' state for one account (`account`: whose). */
interface Flow {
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
}

function freshFlow(account: string | null): Flow {
  return { account, confirmed: false, notice: null, hostRefused: false, hostGone: false, passwordInstead: false, error: null };
}

type FocusTarget = "title" | "confirm" | "mode" | "delete" | "notice";

/** Where focus goes once a step change has rendered, and what's said after (a new object per request). */
interface FocusRequest {
  target: FocusTarget;
  say?: string;
}

/** Opens a support email (subject "Delete my account"); with no email app, an Alert gives the address instead. */
function openSupportEmail() {
  Linking.openURL(SUPPORT_MAILTO).catch(() => Alert.alert(NO_MAIL_APP.title, NO_MAIL_APP.message));
}

/** A failed load's words: Sheltüh's own when it said why, plain ones when it didn't (a 5xx, a page that isn't JSON). */
function loadFailureBody(error: AccountDeletionError): string {
  if (error.kind === "rate-limited") return deleteFailureLine(error);
  if (error.status >= 500 || /^Request failed \(\d+\)\.$/.test(error.message)) return LOAD_SERVER_FAILED;
  return error.message;
}

/**
 * The account's own deletion in the app (docs/design/account-deletion.md §5.6; plan §2.5): what's deleted and
 * what's kept, "Confirm it's you" (the password, Google, or Apple's sheet as the final step on iOS), then the
 * deletion (DELETE /api/me) and the sign-out with this phone's wipe. Signed out, the lists and Sign in; a host, the
 * deletion request (HostSection); an admin, why support does it. Reached from Me and from About; outside account/, so
 * a signed-in account isn't sent away from it (src/fan/member/leave-account.ts).
 *
 * A re-authentication lives in a throwaway session (AuthProvider.reauthenticate…), held here until the deletion
 * uses it; it's ended when the person leaves, the account changes, the app goes to the background, its
 * RECENT_SIGN_IN_MINUTES are up, or the deletion is refused for good.
 *
 * A deletion without a clear answer (none, or a 401) is never taken as one: Supabase Auth is asked about the account
 * with the token that sent it (AccountCheck), and only its "no such user" is a deletion.
 */
export function DeleteAccountScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const auth = useAuth();
  const { state } = auth;
  const api = useApiClient();
  const offered = useOfferedProviders();
  const palette = usePalette();
  const userId = state.status === "signed-in" ? state.userId : null;
  const email = state.status === "signed-in" ? (state.email ?? "") : "";
  const shownEmail = email || NO_EMAIL;
  const providers = state.status === "signed-in" ? state.providers : undefined;

  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [signedOutByServer, setSignedOutByServer] = useState(false);
  // Where focus goes once a step change has rendered.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);

  /** Supabase refused the session (it's been ended): the signed-out state says so, with focus on the title. */
  const signedOutNow = useCallback(() => {
    setSignedOutByServer(true);
    setFocusRequest({ target: "title" });
  }, []);
  const { load, reload, update } = useAccountDeletion(api, userId, { recheck: auth.recheckSession, onSignedOut: signedOutNow });

  // The steps' state, for one account: another account (or none) starts afresh.
  const [flowState, setFlowState] = useState<Flow>(() => freshFlow(userId));
  const flow = flowState.account === userId ? flowState : freshFlow(userId);
  const { confirmed, notice, hostRefused, hostGone, passwordInstead, error: deleteError } = flow;
  const setFlow = useCallback(
    (patch: Partial<Omit<Flow, "account">>) =>
      setFlowState((previous) => ({ ...(previous.account === userId ? previous : freshFlow(userId)), ...patch })),
    [userId],
  );
  const setDeleteError = useCallback((error: string | null) => setFlow({ error }), [setFlow]);
  const [deleting, setDeleting] = useState(false);
  const held = useRef<HeldReauth | null>(null);
  const deletingNow = useRef(false);
  const mounted = useRef(true);
  // The signed-in account now, for a deletion asked for before a change (its Alert was open).
  const currentUser = useRef(userId);
  const titleRef = useRef<TextInstance>(null);
  const deleteButtonRef = useRef<PressableInstance>(null);
  const confirmHeadingRef = useRef<TextInstance>(null);
  const modeHeadingRef = useRef<TextInstance>(null);
  const noticeRef = useRef<TextInstance>(null);
  const deletedTitleRef = useRef<TextInstance>(null);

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

  // Another account (or none): a re-authentication of the last one is no use (its steps start over: `flow`).
  useEffect(() => {
    if (!deletingNow.current) dropReauth();
  }, [userId, dropReauth]);

  // A held confirmation ends when the app goes to the background (whoever has the phone next isn't confirmed), and
  // once its minutes are up (the deletion would be refused anyway): step 5 again, saying why.
  useEffect(() => {
    if (!confirmed) return;
    const end = (why: ConfirmNotice) => {
      if (deletingNow.current || !held.current) return;
      dropReauth();
      setFlow({ confirmed: false, notice: why, error: null });
    };
    const timer = setTimeout(() => end("stale"), RECENT_SIGN_IN_MINUTES * 60_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") end("left");
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [confirmed, dropReauth, setFlow]);

  // While deleting, Back (the header's, Android's, the iOS swipe) does nothing: the person sees how it ends.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !deleting });
    if (!deleting) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [deleting, navigation]);

  // Focus goes where a step change sends it, once that step has rendered, then anything it says is said.
  useEffect(() => {
    if (!focusRequest) return;
    const { target, say } = focusRequest;
    const refs = { title: titleRef, confirm: confirmHeadingRef, mode: modeHeadingRef, notice: noticeRef, delete: deleteButtonRef };
    return focusOn(refs[target], say ? () => announceQueued(say) : undefined);
  }, [focusRequest]);

  // Once an account's state has loaded, focus goes to the title (once per account: a reload brings its own focus).
  const titleFocusedFor = useRef<string | null>(null);
  const loaded = load.status === "ready";
  useEffect(() => {
    if (!loaded || !userId || titleFocusedFor.current === userId) return;
    titleFocusedFor.current = userId;
    return focusOn(titleRef);
  }, [loaded, userId]);

  // On arriving at Deleted, once (the sign-out's cleanup result, landing after, doesn't say it again).
  const arrivedDeleted = deleted !== null;
  useEffect(() => {
    if (!arrivedDeleted) return;
    return focusOn(deletedTitleRef, () => announceQueued(DELETED_ANNOUNCEMENT));
  }, [arrivedDeleted]);

  const back = () => {
    if (deletingNow.current) return;
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  /**
   * Deleted (a 204, or Supabase Auth says the account is gone): signed out here with this phone's wipe, which runs
   * whatever Supabase's sign-out does (`accountDeleted`), so the deleted account is never shown signed in again.
   */
  const finishDeleted = useCallback(
    async (appleCodeSent: boolean) => {
      // The account and its sessions are gone: the re-authentication goes with them (nothing to end).
      held.current = null;
      const hadApple = providers?.includes("apple") ?? false;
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
    (why: "stale" | "refused", method: ConfirmMethod) => {
      if (method.kind === "apple") {
        setFlow({ confirmed: false, error: NOT_DELETED });
        return;
      }
      setFlow({ confirmed: false, notice: why, error: null });
      const say = why === "stale" ? staleLine({ google: method.kind === "confirm" && method.google }) : CONFIRM_REFUSED;
      setFocusRequest({ target: "confirm", say });
    },
    [setFlow],
  );

  /**
   * After no answer or a 401: what Supabase Auth says about the account, asked with the token that sent the deletion
   * (the held re-authentication's, else the app's). Only "no such user" is a deletion.
   */
  const unclear = useCallback(
    async (kind: "no-answer" | "signed-out", sender: Reauthentication | undefined, method: ConfirmMethod, appleCodeSent: boolean) => {
      const check: AccountCheck = sender ? await sender.checkAccount() : await auth.checkAccount();
      if (check === "deleted") {
        await finishDeleted(appleCodeSent);
        return;
      }
      // Apple's code is spent; leaving (mid-deletion) ends any re-authentication too.
      if (held.current?.apple || !mounted.current) dropReauth();
      if (check === "unknown" || (check === "exists" && kind === "no-answer")) {
        // No answer either, or still there just now with the deletion perhaps still going through.
        setDeleteError(MAYBE_DELETED);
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
      if (session === "signed-out") signedOutNow();
      else if (session === "signed-in") confirmAgain("refused", method);
      else setDeleteError(NOT_DELETED);
    },
    [auth, confirmAgain, dropReauth, finishDeleted, setDeleteError, signedOutNow],
  );

  /** A deletion that didn't happen (or may have): what it said, and what's done with the re-authentication. */
  const refused = useCallback(
    async (error: unknown, sender: Reauthentication | undefined, method: ConfirmMethod, appleCodeSent: boolean) => {
      const failure = error instanceof AccountDeletionError ? error : new AccountDeletionError("failed", String(error), 0);
      if (failure.kind === "no-answer" || failure.kind === "signed-out") {
        // Asked before anything is ended: ending the throwaway session would make its token useless for the check.
        await unclear(failure.kind, sender, method, appleCodeSent);
        return;
      }
      if (held.current?.apple || !mounted.current) dropReauth();
      switch (failure.kind) {
        case "recent-sign-in":
          dropReauth();
          confirmAgain("stale", method);
          return;
        case "host":
        case "admin": {
          dropReauth();
          setFlow({ confirmed: false, hostRefused: failure.kind === "host", error: null });
          const next = await reload();
          if (next) setFocusRequest({ target: "mode", say: next.mode === "admin" ? ADMIN_REFUSED : HOST_REFUSED });
          return;
        }
        default:
          setDeleteError(deleteFailureLine(failure));
      }
    },
    [confirmAgain, dropReauth, reload, setDeleteError, setFlow, unclear],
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
      setDeleting(true);
      setDeleteError(null);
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
      }
    },
    [api, dropReauth, finishDeleted, refused, setDeleteError, setFlow],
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

  /** Step 6A: Apple's sheet is the confirmation; its token and code go straight to the deletion. */
  const appleUnderWay = useRef(false);
  const deleteWithApple = async (method: ConfirmMethod) => {
    if (deletingNow.current || appleUnderWay.current || !userId) return;
    const forUser = userId;
    appleUnderWay.current = true;
    setDeleteError(null);
    let ranDelete = false;
    try {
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
      setDeleteError(providerReauthErrorCopy(error, "apple", { email: shownEmail }));
    } finally {
      appleUnderWay.current = false;
      // runDelete ends its own busy state; a sheet or exchange that didn't reach it ends it here.
      if (!ranDelete) {
        deletingNow.current = false;
        if (mounted.current) setDeleting(false);
      }
    }
  };

  const onConfirmed = (reauth: Reauthentication) => {
    dropReauth();
    if (reauth.userId !== currentUser.current) {
      void reauth.end();
      return;
    }
    held.current = { reauth, apple: false };
    setFlow({ notice: null, confirmed: true, error: null });
    setFocusRequest({ target: "delete", say: CONFIRMED_ANNOUNCEMENT });
  };

  /** A host request refused in a way that changes the screen (HostSection's onRefused). */
  const hostRefusal = async (refusal: HostRefusal): Promise<boolean> => {
    if (refusal === "signed-out") {
      const session = await auth.recheckSession();
      if (session !== "signed-out") return false;
      signedOutNow();
      return true;
    }
    if (refusal === "delete-instead") setFlow({ hostGone: true, hostRefused: false });
    const next = await reload();
    if (!next) return true;
    if (next.mode === "delete") setFocusRequest({ target: "notice" });
    else setFocusRequest({ target: "mode", ...(next.mode === "admin" ? { say: ADMIN_REFUSED } : {}) });
    return true;
  };

  const forgotPassword = () =>
    Alert.alert(RESET_QUESTION.title, RESET_QUESTION.message, [
      { text: "Cancel", style: "cancel" },
      {
        text: RESET_QUESTION.confirm,
        onPress: () => {
          auth.signOut({ alsoWipe: wipeDeviceAccountData }).then(
            () => router.push("/account/reset-password"),
            (error: unknown) => {
              // Signed out, though this phone kept some saved data: the reset still goes ahead.
              if (error instanceof CleanupFailedError) router.push("/account/reset-password");
              else Alert.alert("Still signed in", error instanceof Error ? error.message : "Couldn’t sign out. Try again.");
            },
          );
        },
      },
    ]);

  const header = <FanHeader onBack={back} backDisabled={deleting} />;

  if (deleted) {
    return (
      <>
        {header}
        <Screen>
          <AppText ref={deletedTitleRef} variant="title" accessibilityRole="header">
            {DELETED_TITLE}
          </AppText>
          <View style={styles.paragraphs}>
            <AppText>{DELETED_BODY}</AppText>
            <AppText>{DELETED_TICKETS}</AppText>
            {deleted.apple ? <AppText>{deleted.apple === "asked" ? DELETED_APPLE_ASKED : DELETED_APPLE}</AppText> : null}
            {deleted.cleanupFailed ? (
              <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
                {CLEANUP_FAILED_MESSAGE}
              </AppText>
            ) : null}
          </View>
          <View style={styles.action}>
            <Button hug="start" variant="solid" label="Back to Scene" onPress={() => router.replace("/")} />
          </View>
        </Screen>
      </>
    );
  }

  const title = (
    <AppText ref={titleRef} variant="title" accessibilityRole="header">
      {SCREEN_TITLE}
    </AppText>
  );
  const supportLink = <TextLink label={SUPPORT_LINK} hint="Opens your email app" onPress={openSupportEmail} />;
  const deleteOnSite = <TextLink label="Delete at sheltuh.com.au" hint="Opens in your browser" onPress={() => openSitePage(siteUrl("/account/delete"))} />;

  if (state.status === "signed-out" || state.status === "unconfigured") {
    const configured = state.status === "signed-out";
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedOutByServer && configured ? <ErrorLine message={SIGNED_OUT_BY_SERVER} /> : null}
          {configured ? (
            <>
              <AppText tone="muted">{SIGNED_OUT_INTRO}</AppText>
              <View style={styles.signIn}>
                <Button
                  variant="solid"
                  label="Sign in"
                  onPress={() => {
                    setSignedOutByServer(false);
                    router.push("/account/sign-in");
                  }}
                />
              </View>
            </>
          ) : (
            <>
              <AppText tone="muted">{UNCONFIGURED_LINE}</AppText>
              {deleteOnSite}
            </>
          )}
          <Lists deleted={DELETED_WITH_ACCOUNT} kept={KEPT_AFTER_DELETION} />
          <View style={styles.section}>
            <AppText variant="bodyS" tone="muted">
              Can’t sign in?
            </AppText>
            {supportLink}
          </View>
        </Screen>
      </>
    );
  }

  if (state.status === "offline") {
    return (
      <>
        {header}
        <Screen>
          {title}
          <StateMessage alert title={LOAD_FAILED} body={OFFLINE_MESSAGE} action={{ label: "Try again", onPress: () => void auth.retrySession() }} />
        </Screen>
      </>
    );
  }

  if (state.status === "loading" || load.status === "loading" || load.status === "idle") {
    return (
      <>
        {header}
        <Screen>
          {title}
          <View accessible accessibilityLabel="Loading your account" accessibilityState={{ busy: true }} style={styles.placeholder}>
            <View style={[styles.bar, { height: 20, width: "60%", backgroundColor: palette.surface }]} />
            <View style={[styles.bar, { height: 16, width: "90%", backgroundColor: palette.surface }]} />
          </View>
        </Screen>
      </>
    );
  }

  if (load.status === "error") {
    return (
      <>
        {header}
        <Screen>
          {title}
          <StateMessage alert title={LOAD_FAILED} body={loadFailureBody(load.error)} action={{ label: "Try again", onPress: () => void reload() }} />
        </Screen>
      </>
    );
  }

  const deletion: AccountDeletionState = load.state;
  const signedInAs = (
    <View>
      <AppText variant="label" tone="muted">
        Signed in as
      </AppText>
      <AppText selectable style={styles.email}>
        {shownEmail}
      </AppText>
    </View>
  );

  if (deletion.mode === "host") {
    const changed = (request: AccountDeletionRequestState) =>
      update({ ...deletion, host: { name: deletion.host?.name ?? "", requestedAt: request.requestedAt } });
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedInAs}
          {hostRefused ? (
            <RuledBlock>
              <AppText>{HOST_REFUSED}</AppText>
            </RuledBlock>
          ) : null}
          <UpcomingTickets upcoming={deletion.upcoming} email={email} />
          <View style={styles.section}>
            <HostSection
              api={api}
              host={deletion.host}
              email={email}
              headingRef={modeHeadingRef}
              onChanged={changed}
              onRefused={hostRefusal}
              onEmailSupport={openSupportEmail}
            />
          </View>
          <Lists
            deletedHeading={HOST_DELETED_HEADING}
            deleted={deletedWithHostAccount(deletion.withdrawsBuyerDetails)}
            kept={[...keptAfterDeletion(deletion.withdrawsBuyerDetails), HOST_KEPT_ITEM]}
            withPrivacy
          />
        </Screen>
      </>
    );
  }

  const lists = <Lists deleted={deletedWithAccount(deletion.withdrawsBuyerDetails)} kept={keptAfterDeletion(deletion.withdrawsBuyerDetails)} withPrivacy />;

  if (deletion.mode === "admin") {
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedInAs}
          <UpcomingTickets upcoming={deletion.upcoming} email={email} />
          <View style={styles.section}>
            <Section title={ADMIN_HEADING} titleRef={modeHeadingRef}>
              <AppText>{ADMIN_BODY}</AppText>
              {supportLink}
            </Section>
          </View>
          {lists}
        </Screen>
      </>
    );
  }

  const usual = confirmMethodFor(providers, offered, Platform.OS);
  const fallback = usual.kind === "apple" ? passwordFallback(providers, offered) : null;
  const method: ConfirmMethod = passwordInstead && fallback ? fallback : usual;
  const step: "apple" | "delete" | "confirm" | "none" =
    method.kind === "apple" ? "apple" : confirmed || (deletion.recentSignIn && !notice) ? "delete" : method.kind === "confirm" ? "confirm" : "none";
  const noticeLine =
    notice === "stale"
      ? staleLine({ google: method.kind === "confirm" && method.google })
      : notice === "refused"
        ? CONFIRM_REFUSED
        : notice === "left"
          ? LEFT_APP_LINE
          : null;

  /** The Apple path failed, and the account has a password: step 5 instead (that deletion can't revoke Apple). */
  const usePasswordInstead = () => {
    setFlow({ passwordInstead: true, error: null });
    setFocusRequest({ target: deletion.recentSignIn ? "delete" : "confirm" });
  };

  return (
    <>
      {header}
      <Screen>
        {title}
        {signedInAs}
        {hostGone ? (
          <RuledBlock>
            <AppText ref={noticeRef}>{HOST_NO_LONGER}</AppText>
          </RuledBlock>
        ) : null}
        <UpcomingTickets upcoming={deletion.upcoming} email={email} />
        {lists}
        <View style={styles.section}>
          {step === "confirm" && method.kind === "confirm" ? (
            <ConfirmStep
              method={method}
              email={shownEmail}
              notice={noticeLine}
              headingRef={confirmHeadingRef}
              onConfirmed={onConfirmed}
              onForgotPassword={forgotPassword}
            />
          ) : step === "none" && method.kind === "none" ? (
            <Section title={CONFIRM_HEADING} titleRef={confirmHeadingRef}>
              <AppText>{noMethodLine(method.appleOnAndroid)}</AppText>
              <View style={styles.links}>
                {deleteOnSite}
                <TextLink label="Forgot password?" role="button" hint={FORGOT_HINT} onPress={forgotPassword} />
              </View>
            </Section>
          ) : (
            <Section title={DELETE_HEADING}>
              <AppText>{CANT_UNDO}</AppText>
              {step === "apple" ? <AppText>{APPLE_CONFIRMS}</AppText> : null}
              <View style={styles.deleteButton}>
                <Button
                  ref={deleteButtonRef}
                  variant="danger"
                  label="Delete account"
                  busy={deleting}
                  busyLabel="Deleting…"
                  {...(step === "apple" ? { hint: "Asks you to confirm with Apple" } : {})}
                  onPress={() => (step === "apple" ? void deleteWithApple(method) : askToDelete(method))}
                />
              </View>
              <View style={deleteError ? styles.errorUnder : null}>
                <ErrorLine message={deleteError} testID="delete-error" />
              </View>
              {step === "apple" && deleteError && !deleting ? (
                fallback ? (
                  <TextLink label={USE_PASSWORD_INSTEAD} role="button" onPress={usePasswordInstead} />
                ) : (
                  <View>
                    <AppText variant="bodyS" tone="muted">
                      {APPLE_FALLBACK_SUPPORT}
                    </AppText>
                    {supportLink}
                  </View>
                )
              ) : null}
            </Section>
          )}
        </View>
      </Screen>
    </>
  );
}

/** The two shared lists (`deletedHeading`: host mode's "What we'll delete"), and (signed in) the privacy policy link. */
function Lists({
  deleted,
  kept,
  withPrivacy = false,
  deletedHeading = DELETED_HEADING,
}: {
  deleted: readonly string[];
  kept: readonly string[];
  withPrivacy?: boolean;
  deletedHeading?: string;
}) {
  return (
    <>
      <View style={styles.section}>
        <Section title={deletedHeading}>
          <BulletList items={deleted} />
        </Section>
      </View>
      <View style={styles.section}>
        <Section title={KEPT_HEADING}>
          <BulletList items={kept} />
          {withPrivacy ? <TextLink label="Privacy policy" hint="Opens in your browser" onPress={() => openSitePage(privacyUrl())} /> : null}
        </Section>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // The column puts 16 between blocks: sections get 16 more (32 apart).
  section: { marginTop: space(2) },
  signIn: { marginTop: space(1) },
  email: { marginTop: space(0.5) },
  paragraphs: { rowGap: space(2), marginTop: -space(1) },
  action: { marginTop: space(1) },
  placeholder: { rowGap: space(1), marginTop: space(1) },
  bar: { borderRadius: radius.control },
  links: { marginTop: space(1) },
  // 24 from the lines above it.
  deleteButton: { marginTop: space(2) },
  errorUnder: { marginTop: space(1) },
});

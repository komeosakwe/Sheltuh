import { useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, BackHandler, Linking, Platform, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { AccountDeletionError, deleteAccount } from "~/api/account";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { providerReauthErrorCopy } from "~/auth/auth-errors";
import { CLEANUP_FAILED_MESSAGE, CleanupFailedError, useAuth, type Reauthentication } from "~/auth/AuthProvider";
import { useOfferedProviders } from "~/auth/useOfferedProviders";
import { wipeDeviceAccountData } from "~/door/sign-out";
import { FanHeader } from "~/fan/FanHeader";
import { deletedWithAccount, DELETED_WITH_ACCOUNT, keptAfterDeletion, KEPT_AFTER_DELETION, type AccountDeletionState } from "~/shared";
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
import { BulletList, ErrorLine, RuledBlock, Section, UpcomingTickets } from "./parts";
import { useAccountDeletion } from "./useAccountDeletion";
import {
  ADMIN_BODY,
  ADMIN_HEADING,
  APPLE_CONFIRMS,
  CANT_UNDO,
  CONFIRM_HEADING,
  CONFIRMED_ANNOUNCEMENT,
  confirmMethodFor,
  DELETE_HEADING,
  DELETE_QUESTION,
  DELETED_ANNOUNCEMENT,
  DELETED_APPLE,
  DELETED_BODY,
  DELETED_HEADING,
  DELETED_TICKETS,
  DELETED_TITLE,
  DELETING_ANNOUNCEMENT,
  deleteFailureLine,
  HOST_REFUSED,
  HOST_WHY,
  hostHeading,
  hostHow,
  KEPT_HEADING,
  LOAD_FAILED,
  MAYBE_DELETED,
  noMethodLine,
  NOT_DELETED,
  NOT_DELETED_OFFLINE,
  RESET_QUESTION,
  SCREEN_TITLE,
  SIGNED_OUT_BY_SERVER,
  SIGNED_OUT_INTRO,
  SUPPORT_LINK,
  SUPPORT_MAILTO,
  type ConfirmMethod,
} from "./words";

/** Deleted: kept by the screen once it's happened, whatever the auth state does next. */
interface Deleted {
  /** The account signed in with Apple and no Apple code went with the deletion (not revoked: say where to). */
  appleNotRevoked: boolean;
  /** Signed out, but this phone couldn't clear all its saved data. */
  cleanupFailed: boolean;
}

/** Where the person's re-authentication came from, for what a failed deletion does with it. */
interface HeldReauth {
  reauth: Reauthentication;
  /** Apple's code is single use: a failed deletion ends it, and the next try opens Apple's sheet again. */
  apple: boolean;
}

/** The steps' state for one account (`account`: whose). */
interface Flow {
  account: string | null;
  /** Confirmed it's you (a re-authentication is held): step 6. */
  confirmed: boolean;
  /** A deletion was refused for want of a recent sign-in: step 5 again, with the 10-minute line. */
  stale: boolean;
  /** A deletion was refused because the account hosts: host mode says why. */
  hostRefused: boolean;
  /** The deletion's error line. */
  error: string | null;
}

function freshFlow(account: string | null): Flow {
  return { account, confirmed: false, stale: false, hostRefused: false, error: null };
}

function openSupportEmail() {
  Linking.openURL(SUPPORT_MAILTO).catch(() => undefined);
}

/**
 * The account's own deletion in the app (docs/design/account-deletion.md §5.6; plan §2.5): what's deleted and
 * what's kept, "Confirm it's you" (the password, Google, or Apple's sheet as the final step on iOS), then the
 * deletion (DELETE /api/me) and the sign-out with this phone's wipe. Signed out, the lists and Sign in; a host or an
 * admin, why support does it. Reached from Me and from About; outside account/, so a signed-in account isn't sent
 * away from it (src/fan/member/leave-account.ts).
 *
 * A re-authentication lives in a throwaway session (AuthProvider.reauthenticate…), held here until the deletion
 * uses it; it's ended when the person leaves, the account changes, or the deletion is refused for good.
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
  const providers = state.status === "signed-in" ? state.providers : undefined;
  const { load, reload } = useAccountDeletion(api, userId);

  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [signedOutByServer, setSignedOutByServer] = useState(false);
  // The steps' state, for one account: another account (or none) starts afresh.
  const [flowState, setFlowState] = useState<Flow>(() => freshFlow(userId));
  const flow = flowState.account === userId ? flowState : freshFlow(userId);
  const { confirmed, stale, hostRefused, error: deleteError } = flow;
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
  const deleteButtonRef = useRef<PressableInstance>(null);
  const confirmHeadingRef = useRef<TextInstance>(null);
  const modeHeadingRef = useRef<TextInstance>(null);
  const deletedTitleRef = useRef<TextInstance>(null);
  // Where focus goes once a step change has rendered: a new object per request, so each is acted on once.
  const [focusRequest, setFocusRequest] = useState<{ target: "confirm" | "mode" | "delete" } | null>(null);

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

  // While deleting, Back (the header's, Android's, the iOS swipe) does nothing: the person sees how it ends.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !deleting });
    if (!deleting) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [deleting, navigation]);

  // Focus goes where a step change sends it, once that step has rendered.
  useEffect(() => {
    if (!focusRequest) return;
    const { target } = focusRequest;
    const ref = target === "confirm" ? confirmHeadingRef : target === "mode" ? modeHeadingRef : deleteButtonRef;
    return focusOn(ref, target === "delete" ? () => announceQueued(CONFIRMED_ANNOUNCEMENT) : undefined);
  }, [focusRequest]);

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

  /** Deleted (a 204, or no answer and the session's gone): signed out here with this phone's wipe. */
  const finishDeleted = useCallback(
    async (appleCodeSent: boolean) => {
      // The account and its sessions are gone: the re-authentication goes with them (nothing to end).
      held.current = null;
      const hadApple = providers?.includes("apple") ?? false;
      const shown: Deleted = { appleNotRevoked: hadApple && !appleCodeSent, cleanupFailed: false };
      setDeleted(shown);
      try {
        await auth.signOut({ alsoWipe: wipeDeviceAccountData });
      } catch (error) {
        // SignOutFailedError: the copy left here is of a deleted account, which nothing accepts; it ends on its next use.
        if (error instanceof CleanupFailedError && mounted.current) setDeleted({ ...shown, cleanupFailed: true });
      }
    },
    [auth, providers],
  );

  /** A deletion that didn't happen: what it said, and what's done with the re-authentication. */
  const refused = useCallback(
    async (error: unknown, method: ConfirmMethod, appleCodeSent: boolean) => {
      const failure = error instanceof AccountDeletionError ? error : new AccountDeletionError("failed", String(error), 0);
      // Apple's code is spent; leaving (mid-deletion) ends any re-authentication too.
      if (held.current?.apple || !mounted.current) dropReauth();
      switch (failure.kind) {
        case "signed-out": {
          dropReauth();
          const check = await auth.recheckSession();
          if (check === "signed-out") setSignedOutByServer(true);
          else setDeleteError(NOT_DELETED);
          return;
        }
        case "recent-sign-in":
          dropReauth();
          if (method.kind === "apple") {
            setFlow({ confirmed: false, error: NOT_DELETED });
            return;
          }
          setFlow({ confirmed: false, stale: true, error: null });
          setFocusRequest({ target: "confirm" });
          return;
        case "host":
        case "admin":
          dropReauth();
          setFlow({ confirmed: false, hostRefused: failure.kind === "host", error: null });
          await reload();
          setFocusRequest({ target: "mode" });
          return;
        case "no-answer": {
          const check = await auth.recheckSession();
          if (check === "signed-out") {
            await finishDeleted(appleCodeSent);
            return;
          }
          setDeleteError(check === "signed-in" ? NOT_DELETED_OFFLINE : MAYBE_DELETED);
          return;
        }
        default:
          setDeleteError(deleteFailureLine(failure));
      }
    },
    [auth, dropReauth, finishDeleted, reload, setDeleteError, setFlow],
  );

  /** DELETE /api/me, with the held re-authentication's session when there is one (else the app's). */
  const runDelete = useCallback(
    async (method: ConfirmMethod) => {
      deletingNow.current = true;
      setDeleting(true);
      setDeleteError(null);
      announceQueued(DELETING_ANNOUNCEMENT);
      const reauth = held.current?.reauth;
      const appleAuthorizationCode = reauth?.appleAuthorizationCode;
      try {
        if (!api) throw new AccountDeletionError("failed", OFFLINE_MESSAGE, 0);
        await deleteAccount(api, {
          ...(reauth ? { getToken: () => reauth.getAccessToken() } : {}),
          ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}),
        });
        await finishDeleted(appleAuthorizationCode !== undefined);
      } catch (error) {
        await refused(error, method, appleAuthorizationCode !== undefined);
      } finally {
        deletingNow.current = false;
        if (mounted.current) setDeleting(false);
      }
    },
    [api, finishDeleted, refused, setDeleteError],
  );

  /** Step 6: asks first (Cancel / Delete), then deletes. */
  const askToDelete = (method: ConfirmMethod) => {
    if (deletingNow.current) return;
    Alert.alert(
      DELETE_QUESTION.title,
      DELETE_QUESTION.message,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => void runDelete(method) },
      ],
      { cancelable: true },
    );
  };

  /** Step 6A: Apple's sheet is the confirmation; its token and code go straight to the deletion. */
  const appleUnderWay = useRef(false);
  const deleteWithApple = async (method: ConfirmMethod) => {
    if (deletingNow.current || appleUnderWay.current) return;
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
      if (!mounted.current) {
        void result.end();
        return;
      }
      dropReauth();
      held.current = { reauth: result, apple: true };
      ranDelete = true;
      await runDelete(method);
    } catch (error) {
      setDeleteError(providerReauthErrorCopy(error, "apple", { email }));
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
    held.current = { reauth, apple: false };
    setFlow({ stale: false, confirmed: true, error: null });
    setFocusRequest({ target: "delete" });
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

  const header = <FanHeader onBack={back} />;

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
            {deleted.appleNotRevoked ? <AppText>{DELETED_APPLE}</AppText> : null}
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
    <AppText variant="title" accessibilityRole="header">
      {SCREEN_TITLE}
    </AppText>
  );

  if (state.status === "signed-out" || state.status === "unconfigured") {
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedOutByServer && state.status === "signed-out" ? <ErrorLine message={SIGNED_OUT_BY_SERVER} /> : null}
          <AppText tone="muted">{SIGNED_OUT_INTRO}</AppText>
          {state.status === "signed-out" ? (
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
          ) : null}
          <Lists deleted={DELETED_WITH_ACCOUNT} kept={KEPT_AFTER_DELETION} />
          <View style={styles.section}>
            <AppText variant="bodyS" tone="muted">
              Can’t sign in?
            </AppText>
            <TextLink label={SUPPORT_LINK} onPress={openSupportEmail} />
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
          <StateMessage alert title={LOAD_FAILED} body={load.error.message} action={{ label: "Try again", onPress: () => void reload() }} />
        </Screen>
      </>
    );
  }

  const deletion: AccountDeletionState = load.state;
  const method = confirmMethodFor(providers, offered, Platform.OS);
  const lists = <Lists deleted={deletedWithAccount(deletion.withdrawsBuyerDetails)} kept={keptAfterDeletion(deletion.withdrawsBuyerDetails)} withPrivacy />;
  const signedInAs = (
    <View>
      <AppText variant="label" tone="muted">
        Signed in as
      </AppText>
      <AppText selectable style={styles.email}>
        {email}
      </AppText>
    </View>
  );

  if (deletion.mode !== "delete") {
    const host = deletion.mode === "host";
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedInAs}
          {host && hostRefused ? (
            <RuledBlock>
              <AppText>{HOST_REFUSED}</AppText>
            </RuledBlock>
          ) : null}
          <UpcomingTickets upcoming={deletion.upcoming} email={email} />
          <View style={styles.section}>
            <Section title={host ? hostHeading(deletion.host?.name) : ADMIN_HEADING} titleRef={modeHeadingRef}>
              {host ? (
                <>
                  <AppText>{HOST_WHY}</AppText>
                  <AppText>{hostHow(email)}</AppText>
                </>
              ) : (
                <AppText>{ADMIN_BODY}</AppText>
              )}
              <TextLink label={SUPPORT_LINK} onPress={openSupportEmail} />
            </Section>
          </View>
          {lists}
        </Screen>
      </>
    );
  }

  const step: "apple" | "delete" | "confirm" | "none" =
    method.kind === "apple" ? "apple" : confirmed || (deletion.recentSignIn && !stale) ? "delete" : method.kind === "confirm" ? "confirm" : "none";

  return (
    <>
      {header}
      <Screen>
        {title}
        {signedInAs}
        <UpcomingTickets upcoming={deletion.upcoming} email={email} />
        {lists}
        <View style={styles.section}>
          {step === "confirm" && method.kind === "confirm" ? (
            <ConfirmStep
              method={method}
              email={email}
              stale={stale}
              headingRef={confirmHeadingRef}
              onConfirmed={onConfirmed}
              onForgotPassword={forgotPassword}
            />
          ) : step === "none" && method.kind === "none" ? (
            <Section title={CONFIRM_HEADING} titleRef={confirmHeadingRef}>
              <AppText>{noMethodLine(method.appleOnAndroid)}</AppText>
              <View style={styles.links}>
                <TextLink label="Delete at sheltuh.com.au" hint="Opens in your browser" onPress={() => openSitePage(siteUrl("/account/delete"))} />
                <TextLink label="Forgot password?" onPress={forgotPassword} />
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
            </Section>
          )}
        </View>
      </Screen>
    </>
  );
}

/** The two shared lists, and (signed in) the privacy policy link. */
function Lists({ deleted, kept, withPrivacy = false }: { deleted: readonly string[]; kept: readonly string[]; withPrivacy?: boolean }) {
  return (
    <>
      <View style={styles.section}>
        <Section title={DELETED_HEADING}>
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

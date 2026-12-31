import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, Platform, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import type { AccountDeletionError } from "~/api/account";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { CLEANUP_FAILED_MESSAGE, CleanupFailedError, useAuth } from "~/auth/AuthProvider";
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
import { HostSection, OpenRequest, type HostRefusal } from "./HostSection";
import { BulletList, ErrorLine, RuledBlock, Section, UpcomingTickets } from "./parts";
import { useAccountDeletion } from "./useAccountDeletion";
import { useDeleteFlow, type FocusRequest } from "./useDeleteFlow";
import {
  ADMIN_BODY,
  ADMIN_HEADING,
  SUPPORT_BODY,
  SUPPORT_HEADING,
  ADMIN_REFUSED,
  APPLE_CONFIRMS,
  APPLE_FALLBACK_SUPPORT,
  CANT_UNDO,
  CONFIRM_HEADING,
  CONFIRM_REFUSED,
  confirmMethodFor,
  DELETE_HEADING,
  DELETED_ANNOUNCEMENT,
  DELETED_APPLE,
  DELETED_APPLE_ASKED,
  DELETED_BODY,
  DELETED_HEADING,
  DELETED_TICKETS,
  DELETED_TITLE,
  deleteFailureLine,
  FORGOT_HINT,
  HOST_DELETED_HEADING,
  HOST_NO_LONGER,
  HOST_REFUSED,
  SUPPORT_DELETES,
  KEPT_HEADING,
  LEFT_APP_LINE,
  BY_EMAIL_BODY,
  BY_EMAIL_TITLE,
  LOAD_FAILED,
  LOAD_SERVER_FAILED,
  NO_EMAIL,
  NO_MAIL_APP,
  noMethodLine,
  offersSupport,
  passwordFallback,
  REQUEST_CANCELLED,
  RESET_QUESTION,
  SCREEN_TITLE,
  SIGNED_OUT_BY_SERVER,
  SIGNED_OUT_INTRO,
  staleLine,
  SUPPORT_LINK,
  SUPPORT_MAILTO,
  UNCONFIGURED_LINE,
  UNSURE_CONFIRM,
  USE_PASSWORD_INSTEAD,
  type ConfirmMethod,
} from "./words";

/** Opens a support email (subject "Delete my account"); with no email app, an Alert gives the address instead. */
function openSupportEmail() {
  Linking.openURL(SUPPORT_MAILTO).catch(() => Alert.alert(NO_MAIL_APP.title, NO_MAIL_APP.message));
}

/** A failed load's words: Sheltüh's own when it said why, plain ones when it didn't (a 5xx, a page that isn't JSON). */
function loadFailureBody(error: AccountDeletionError): string {
  if (error.kind === "rate-limited") return deleteFailureLine(error);
  // An answer that wasn't the API's: this screen's own words.
  if (error.status >= 500 || error.bodyMissing) return LOAD_SERVER_FAILED;
  return error.message;
}

/**
 * The account's own deletion in the app (docs/design/account-deletion.md §5.6; plan §2.5): what's deleted and
 * what's kept, "Confirm it's you" (the password, Google, or Apple's sheet as the final step on iOS), then the
 * deletion (DELETE /api/me) and the sign-out with this phone's wipe. Signed out, the lists and Sign in; a host, the
 * deletion request (HostSection); an admin, why support does it. Reached from Me and from About; outside account/, so
 * a signed-in account isn't sent away from it (src/fan/member/leave-account.ts).
 *
 * The deletion itself (the held re-authentication, DELETE /api/me and its answers) is useDeleteFlow's; this screen
 * shows where it is, reads the account's state (useAccountDeletion) and moves focus as steps change.
 */
export function DeleteAccountScreen() {
  const router = useRouter();
  const auth = useAuth();
  const { state } = auth;
  const api = useApiClient();
  const offered = useOfferedProviders();
  const palette = usePalette();
  const userId = state.status === "signed-in" ? state.userId : null;
  const email = state.status === "signed-in" ? (state.email ?? "") : "";
  const shownEmail = email || NO_EMAIL;
  const providers = state.status === "signed-in" ? state.providers : undefined;

  const [signedOutByServer, setSignedOutByServer] = useState(false);
  // Where focus goes once a step change has rendered.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);

  /** Supabase refused the session (it's been ended): the signed-out state says so, with focus on the title. */
  const signedOutNow = useCallback(() => {
    setSignedOutByServer(true);
    setFocusRequest({ target: "title" });
  }, []);
  const { load, reload, update } = useAccountDeletion(api, userId, { recheck: auth.recheckSession, onSignedOut: signedOutNow });
  const { flow, setFlow, deleting, deleted, askToDelete, deleteWithApple, onConfirmed, providerGate } = useDeleteFlow({
    api,
    userId,
    email: shownEmail,
    providers,
    reload,
    onSignedOut: signedOutNow,
    requestFocus: setFocusRequest,
  });
  const { confirmed, notice, hostRefused, hostGone, passwordInstead, error: deleteError } = flow;

  const titleRef = useRef<TextInstance>(null);
  const deleteButtonRef = useRef<PressableInstance>(null);
  const confirmHeadingRef = useRef<TextInstance>(null);
  const modeHeadingRef = useRef<TextInstance>(null);
  const noticeRef = useRef<TextInstance>(null);
  const deletedTitleRef = useRef<TextInstance>(null);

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
    if (deleting) return;
    if (router.canGoBack()) router.back();
    else router.replace("/");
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
    else {
      const say = next.mode === "admin" ? ADMIN_REFUSED : next.mode === "support" ? SUPPORT_BODY : undefined;
      setFocusRequest({ target: "mode", ...(say ? { say } : {}) });
    }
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
            <Button hug="start" variant="solid" label="Done" onPress={() => router.replace("/")} />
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
  const deleteOnSite = <TextLink label="Delete at sheltuh.com.au" hint="Opens a web page in the app" onPress={() => openSitePage(siteUrl("/account/delete"))} />;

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

  // This server can't delete accounts yet: it says so, or it's from before the route.
  if (load.status === "error" && (load.error.kind === "unavailable" || (load.error.bodyMissing && load.error.status === 404))) {
    return (
      <>
        {header}
        <Screen>
          {title}
          {/* Try again too: a page in the way (a proxy, a Wi-Fi sign-in) can look like a server without the route. */}
          <StateMessage
            title={BY_EMAIL_TITLE}
            body={BY_EMAIL_BODY}
            action={{ label: SUPPORT_LINK, onPress: openSupportEmail }}
            quietAction={{ label: "Try again", onPress: () => void reload() }}
          />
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

  // The open request (any mode: a host whose page support has closed is in delete mode); an older server only says it
  // in `host`.
  const requestedAt = deletion.requestedAt !== undefined ? deletion.requestedAt : (deletion.host?.requestedAt ?? null);
  /** A request made or cancelled: shown at once (both places the state keeps it). */
  const changed = (request: AccountDeletionRequestState) =>
    update({
      ...deletion,
      requestedAt: request.requestedAt,
      ...(deletion.mode === "host" ? { host: { name: deletion.host?.name ?? "", requestedAt: request.requestedAt } } : {}),
    });

  if (deletion.mode === "host") {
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
              requestedAt={requestedAt}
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

  if (deletion.mode === "support") {
    return (
      <>
        {header}
        <Screen>
          {title}
          {signedInAs}
          <UpcomingTickets upcoming={deletion.upcoming} email={email} />
          <View style={styles.section}>
            <Section title={SUPPORT_HEADING} titleRef={modeHeadingRef}>
              <AppText>{SUPPORT_BODY}</AppText>
              {supportLink}
            </Section>
          </View>
          {lists}
        </Screen>
      </>
    );
  }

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
          : notice === "unsure"
            ? UNSURE_CONFIRM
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
        {hostRefused ? (
          <RuledBlock>
            <AppText ref={modeHeadingRef}>{SUPPORT_DELETES}</AppText>
            {supportLink}
          </RuledBlock>
        ) : null}
        {hostGone ? (
          <RuledBlock>
            <AppText ref={noticeRef}>{HOST_NO_LONGER}</AppText>
          </RuledBlock>
        ) : null}
        {requestedAt !== null ? (
          <View style={styles.section}>
            <OpenRequest
              api={api}
              requestedAt={requestedAt}
              onChanged={changed}
              onRefused={hostRefusal}
              onCancelled={() => setFocusRequest({ target: "title", say: REQUEST_CANCELLED })}
            />
          </View>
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
              beforeProvider={providerGate}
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
              {offersSupport(deleteError) && !deleting && (step !== "apple" || fallback) ? supportLink : null}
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
          {withPrivacy ? <TextLink label="Privacy policy" hint="Opens a web page in the app" onPress={() => openSitePage(privacyUrl())} /> : null}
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

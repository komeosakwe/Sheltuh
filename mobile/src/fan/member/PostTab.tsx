import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, RefreshControl, StyleSheet, View } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { PaletteScope, usePalette } from "~/theme/palette";
import { figma, raisedPage, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { siteUrl } from "~/ui/legal";
import { Screen } from "~/ui/Screen";
import { TextLink } from "~/ui/TextLink";
import { useLargeText } from "../large-text";
import { FanHeader } from "../FanHeader";
import { LINK_FAILED_MESSAGE, openInAppBrowser } from "../open-link";
import { ConfirmEmailState } from "./ConfirmEmailState";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "./MemberProvider";
import { TabPlaceholder, TabState } from "./TabState";
import { useMyHost, type MyHostState } from "./useMyHost";

/** The placeholder's name while the account's host is read. */
const LOADING_LABEL = "Loading your host account";
/** Said with the apply button: the form is on the website, which has its own sign-in. */
export const APPLY_ON_WEB = "Opens the form on our website. Sign in there with the same account.";
/** A rejected application with no reviewer note: the support address the site's help page gives (app/help). */
export const REJECTED_NO_NOTE = "Email support@sheltuh.com.au if you’d like to know more or apply again.";

/**
 * Post, the "+" tab (docs/design/app-fan-b1.md §6.9): becoming a host, then posting. Signed out: create an account
 * or sign in. Signed in, by the account's host (GET /organisers/me, read each time the tab
 * opens and on a pull): none yet, pending, not approved, approved, or the email to confirm first. Posting itself is
 * B5's native poster: until it ships its entries are hidden, so the approved state is "You’re a host", the host's
 * name and Door check-in. The application form is the website's /organisers/apply, in the in-app browser: it takes a
 * first application and, after a "no", an edited one.
 */
export function PostTab() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const large = useLargeText();
  const { state: auth, recheckSession, retrySession } = useAuth();
  const account = auth.status === "signed-in" ? auth.userId : null;
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state, refreshing, reload } = useMyHost(api, account, onSignedOut);

  // Read each time the tab is opened (an application decided meanwhile shows at once).
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) reload();
  }, [focused, reload]);
  // And on coming back to the app (Android's browser is its own screen), so an application just sent shows.
  useEffect(() => {
    if (!focused) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") reload();
    });
    return () => subscription.remove();
  }, [focused, reload]);

  const [applyError, setApplyError] = useState<string | null>(null);
  const apply = useCallback(() => {
    setApplyError(null);
    // iOS's browser closes over the app, which never left the screen: read again then.
    openInAppBrowser(siteUrl("/organisers/apply")).then(reload, () => {
      setApplyError(LINK_FAILED_MESSAGE);
      AccessibilityInfo.announceForAccessibility(LINK_FAILED_MESSAGE);
    });
  }, [reload]);

  let body: ReactNode;
  if (auth.status === "signed-out") {
    body = (
      <HostPitch
        lead="Post your events, sell tickets and check people in at the door."
        actions={
          // "Create an account" needs 189 to stay on one line: the pair stacks on phones.
          <ButtonPair>
            <Button paired={large ? "full" : 189} variant="signal" label="Create an account" onPress={() => router.push(FAN_SIGN_UP)} />
            <Button paired={large ? "full" : 189} variant="outline" label="Sign in" onPress={() => router.push(FAN_SIGN_IN)} />
          </ButtonPair>
        }
      />
    );
  } else if (auth.status === "offline") {
    body = (
      <TabState
        alert
        title="Couldn’t load your host account"
        body={OFFLINE_MESSAGE}
        actions={<Button hug size="m" variant="outline" label="Try again" onPress={() => void retrySession().catch(() => undefined)} />}
      />
    );
  } else if (!account) {
    body = <TabPlaceholder label={LOADING_LABEL} />;
  } else {
    body = <HostBody state={state} onRetry={reload} onApply={apply} applyError={applyError} />;
  }

  const loaded = account !== null && state.status !== "loading";
  return (
    // HO2: the raised page, Back at its top left; no name in the bar (the page says "Host on Sheltüh" itself).
    <PaletteScope palette={raisedPage}>
      <View testID="post-screen" style={styles.fill}>
        <FanHeader onBack={() => (router.canGoBack() ? router.back() : router.navigate("/me"))} />
        <Screen
          testID="post-scroll"
          refreshControl={
            loaded ? <RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} /> : undefined
          }
        >
          {body}
          {/* Door staff have no application of their own: the door is in reach from here, whatever the account's host. */}
          <View style={styles.door}>
            <TextLink label="Door check-in" hint="For hosts and their door staff" onPress={() => router.push("/door")} />
          </View>
        </Screen>
      </View>
    </PaletteScope>
  );
}

/** A signed-in account's state, by its host. */
function HostBody({
  state,
  onRetry,
  onApply,
  applyError,
}: {
  state: MyHostState;
  onRetry: () => void;
  onApply: () => void;
  applyError: string | null;
}) {
  switch (state.status) {
    case "loading":
      return <TabPlaceholder label={LOADING_LABEL} />;
    case "unverified":
      return <ConfirmEmailState purpose="to apply" />;
    case "error":
      return (
        <TabState alert title="Couldn’t load your host account" body={state.message} actions={<Button hug size="m" variant="outline" label="Try again" onPress={onRetry} />} />
      );
    case "none":
      return (
        <HostPitch
          lead="For anyone who puts on nights in Melbourne — gigs, openings, workshops, pop-ups."
          actions={<ApplyOnWeb label="Apply" onApply={onApply} error={applyError} />}
        />
      );
    case "host": {
      const { host } = state;
      if (host.status === "pending") {
        return (
          <TabState
            title="Your application is being reviewed"
            body="We’ll let you know once it’s decided."
            extra={
              <AppText variant="metaM" tone="muted" style={styles.extra}>
                {`Applied as ${host.displayName}`}
              </AppText>
            }
          />
        );
      }
      if (host.status === "rejected") {
        const note = host.rejectionReason?.trim();
        // With no reviewer note, a way to ask.
        return (
          <TabState
            title="Application not approved"
            extra={
              note ? (
                <AppText style={styles.extra}>{`Reviewer note: ${note}`}</AppText>
              ) : (
                <AppText tone="muted" selectable style={styles.extra}>
                  {REJECTED_NO_NOTE}
                </AppText>
              )
            }
            actions={<ApplyOnWeb label="Edit and resubmit" onApply={onApply} error={applyError} />}
          />
        );
      }
      // Approved. "Create an event" and "Your events" are B5's native poster: hidden until it ships, so the heading
      // says what the account is rather than offer posting.
      return (
          <TabState
            title="You’re a host"
            extra={
              <AppText variant="metaM" tone="muted" style={styles.extra}>
                {host.displayName}
              </AppText>
            }
          />
      );
    }
  }
}

/** The application form's button (App v8 HO2), the line that says where it opens, and why it couldn't. */
function ApplyOnWeb({ label, onApply, error }: { label: string; onApply: () => void; error: string | null }) {
  return (
    <View style={styles.apply}>
      <Button hug variant="signal" label={label} hint={APPLY_ON_WEB} onPress={onApply} />
      {error ? (
        <AppText variant="fBodyS" tone="danger" style={styles.centred}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

/** App v8 HO2's reasons to host here: each a heading and its line. */
const HOST_REASONS = [
  { title: "New faces for your room", body: "People nearby who like your kind of night find you on the map and in the feed." },
  { title: "Tickets, sorted", body: "Sell in the app. Prices always include fees. Payouts go to your bank through Stripe." },
  { title: "See who’s coming", body: "Going count and avatars on your event. Followers hear about your next one." },
] as const;

/**
 * App v8 HO2, "Host on Sheltüh · why host here": the heading, a line on who it's for, the three reasons, then what
 * to do next (an account first, or, signed in, the application).
 */
function HostPitch({ lead, actions }: { lead: string; actions: ReactNode }) {
  return (
    <View style={styles.pitch}>
      <View style={styles.reason}>
        <AppText variant="fDisplay" accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          Host on Sheltüh
        </AppText>
        <AppText variant="fBodyM" style={styles.words}>
          {lead}
        </AppText>
      </View>
      <View style={styles.reasons}>
        {HOST_REASONS.map((reason) => (
          <View key={reason.title} style={styles.reason}>
            <AppText variant="fTitleS" accessibilityRole="header">
              {reason.title}
            </AppText>
            <AppText variant="fBodyM" style={styles.words}>
              {reason.body}
            </AppText>
          </View>
        ))}
      </View>
      <View style={styles.next}>{actions}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // HO2: 16 between its parts, 24 between the reasons, 8 from a heading to its words.
  pitch: { rowGap: space(2) },
  reasons: { rowGap: space(3) },
  reason: { rowGap: space(1) },
  words: { lineHeight: 24, color: figma.soft },
  next: {},
  door: { alignItems: "center" },
  centred: { textAlign: "center" },
  apply: { rowGap: space(1), alignItems: "center" },
  extra: { marginTop: space(1) },
});

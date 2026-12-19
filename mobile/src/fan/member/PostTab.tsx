import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, type ReactNode } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { useLargeText } from "../large-text";
import { MenuRow } from "../MenuRow";
import { TabScreen } from "../TabScreen";
import { ConfirmEmailState } from "./ConfirmEmailState";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "./MemberProvider";
import { TabPlaceholder, TabState } from "./TabState";
import { useMyHost, type MyHostState } from "./useMyHost";

/** The placeholder's name while the account's host is read. */
const LOADING_LABEL = "Loading your host account";
/** No application yet, while the app has no application form. */
export const APPLY_SOON = "Applying from the app opens soon. We’ll show the form here.";
/** A rejected application with no reviewer note: the support address the site's help page gives (app/help). */
export const REJECTED_NO_NOTE = "Email support@sheltuh.com.au if you’d like to know more or apply again.";

/**
 * Post, the "+" tab (docs/design/app-fan-b1.md §6.9): becoming a host, then posting. Signed out: create an account
 * or sign in. Signed in, by the account's host (GET /organisers/me, read each time the tab
 * opens and on a pull): none yet, pending, not approved, approved, or the email to confirm first. Posting itself is
 * B5's native poster and the application form is §6.13: until they ship, their entries are hidden (never a web
 * hand-off), so the approved state is "You’re a host", the host's name and Door check-in, and the states that would
 * offer the form say what's next instead.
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
    body = <HostBody state={state} onRetry={reload} onDoor={() => router.push("/door")} />;
  }

  const loaded = account !== null && state.status !== "loading";
  return (
    <TabScreen
      title="Post"
      testID="post-screen"
      refreshControl={
        loaded ? <RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} /> : undefined
      }
    >
      {body}
    </TabScreen>
  );
}

/** A signed-in account's state, by its host. */
function HostBody({ state, onRetry, onDoor }: { state: MyHostState; onRetry: () => void; onDoor: () => void }) {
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
      // "Apply to host" opens the native application (§6.13), which ships next: hidden until then, and the line
      // says so rather than promise a form that isn't here.
      return (
        <HostPitch
          lead="For anyone who puts on nights in Melbourne: gigs, openings, workshops, pop-ups."
          actions={
            <AppText tone="muted" style={styles.centred}>
              {APPLY_SOON}
            </AppText>
          }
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
        // "Edit and resubmit" opens the application (§6.13), which ships next: hidden until then. With no reviewer
        // note, a way to ask.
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
          />
        );
      }
      // Approved. "Create an event" and "Your events" are B5's native poster: hidden until it ships, so the heading
      // says what the account is rather than offer posting.
      return (
        <View>
          <TabState
            title="You’re a host"
            extra={
              <AppText variant="metaM" tone="muted" style={styles.extra}>
                {host.displayName}
              </AppText>
            }
          />
          <View style={styles.rows}>
            <MenuRow title="Door check-in" detail="For hosts and their door staff" onPress={onDoor} last />
          </View>
        </View>
      );
    }
  }
}

/** App v8 HO2's reasons to host here: each a heading and its line. */
const HOST_REASONS = [
  { title: "New faces for your room", body: "People nearby who like your kind of night find you in the feed and in search." },
  { title: "Tickets, sorted", body: "Sell in the app. Prices always include fees. Payouts go to your bank through Stripe." },
  { title: "See who’s coming", body: "A going count on your event. Followers hear about your next one." },
] as const;

/**
 * App v8 HO2, "Host on Sheltüh · why host here": the heading, a line on who it's for, the three reasons, then what
 * to do next (an account first, or, signed in, the application, which the app doesn't have yet: APPLY_SOON).
 */
function HostPitch({ lead, actions }: { lead: string; actions: ReactNode }) {
  return (
    <View style={styles.pitch}>
      <View style={styles.reason}>
        <AppText variant="fH2" accessibilityRole="header">
          Host on Sheltüh
        </AppText>
        <AppText variant="fBodyM" tone="muted">
          {lead}
        </AppText>
      </View>
      {HOST_REASONS.map((reason) => (
        <View key={reason.title} style={styles.reason}>
          <AppText variant="fBodyMStrong" accessibilityRole="header">
            {reason.title}
          </AppText>
          <AppText variant="fBodyM" tone="muted">
            {reason.body}
          </AppText>
        </View>
      ))}
      <View style={styles.next}>{actions}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  pitch: { rowGap: space(3) },
  reason: { rowGap: space(1) },
  next: { marginTop: space(1) },
  centred: { textAlign: "center" },
  extra: { marginTop: space(1) },
  rows: { marginTop: space(3) },
});

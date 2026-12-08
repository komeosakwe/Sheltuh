import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, type ReactNode } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { StateMessage } from "~/ui/StateMessage";
import { MenuRow } from "../MenuRow";
import { TabScreen } from "../TabScreen";
import { ConfirmEmailState } from "./ConfirmEmailState";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "./MemberProvider";
import { TabState } from "./TabState";
import { useMyHost, type MyHostState } from "./useMyHost";

/**
 * Post, the "+" tab (docs/design/app-fan-b1.md §6.9): becoming a host, then posting. Signed out: become a host
 * (create an account) or sign in. Signed in, by the account's host (GET /organisers/me, read each time the tab
 * opens and on a pull): none yet, pending, not approved, approved, or the email to confirm first. Posting itself is
 * B5's native poster and the application form is §6.13: until they ship, their entries are hidden (never a web
 * hand-off), so the approved state is the heading, the host's name and Door check-in.
 */
export function PostTab() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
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
      <TabState
        title="Host on Sheltüh"
        body="Post your events, sell tickets and check people in at the door."
        actions={
          <ButtonPair>
            <Button paired variant="signal" label="Become a host" onPress={() => router.push(FAN_SIGN_UP)} />
            <Button paired variant="outline" label="Sign in" onPress={() => router.push(FAN_SIGN_IN)} />
          </ButtonPair>
        }
      />
    );
  } else if (auth.status === "offline") {
    body = (
      <StateMessage
        alert
        title="Couldn’t load your host account"
        body={OFFLINE_MESSAGE}
        action={{ label: "Try again", onPress: () => void retrySession().catch(() => undefined) }}
      />
    );
  } else if (!account) {
    body = <Placeholder />;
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
      return <Placeholder />;
    case "unverified":
      return <ConfirmEmailState purpose="to apply" />;
    case "error":
      return <StateMessage alert title="Couldn’t load your host account" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
    case "none":
      // "Apply to host" opens the native application (§6.13), which ships next: hidden until then.
      return <TabState title="Become a host" body="Tell us what you put on. Takes about five minutes." />;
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
        // "Edit and resubmit" opens the application (§6.13), which ships next: hidden until then.
        return (
          <TabState
            title="Application not approved"
            extra={
              note ? (
                <AppText style={styles.extra}>{`Reviewer note: ${note}`}</AppText>
              ) : undefined
            }
          />
        );
      }
      // Approved. "Create an event" and "Your events" are B5's native poster: hidden until it ships.
      return (
        <View>
          <TabState
            title="Post an event"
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

/** Two static bars while the account's host is read. */
function Placeholder() {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={styles.placeholder}>
      {bar(26, "70%")}
      {bar(20, "90%")}
    </View>
  );
}

const styles = StyleSheet.create({
  extra: { marginTop: space(1) },
  rows: { marginTop: space(3) },
  placeholder: { rowGap: space(1) },
});

import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View, type TextInstance } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useAuth } from "~/auth/AuthProvider";
import { useAccountSignOut } from "~/door/sign-out";
import { useLargeText } from "~/fan/large-text";
import { MenuRow } from "~/fan/MenuRow";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "~/fan/member/MemberProvider";
import { TabPlaceholder, TabState } from "~/fan/member/TabState";
import { TabScreen } from "~/fan/TabScreen";
import { useTicketsRow } from "~/fan/tickets/useTicketsRow";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { versionLine } from "~/ui/version";

/** Said once Sign out has signed out, with focus on "Your account". */
export const SIGNED_OUT_ANNOUNCEMENT = "Signed out";

/**
 * Me (docs/design/app-fan-b1.md §6.7): the fan's account (signed in, its email and Sign out; signed out, Sign in or
 * Create an account; a stored session that can't be refreshed, Try again and still Sign out), the door for hosts
 * and their staff (its own sign-in), About and legal, and the app's version. One Sheltüh account for both: signing
 * out here signs the door out too, with the door's own warning about unsynced let-ins and its wipe
 * (src/door/sign-out.ts). Sign out is busy while it signs out; once it has, focus goes to "Your account" and
 * "Signed out" is said.
 */
export default function MeScreen() {
  const router = useRouter();
  const { state, retrySession } = useAuth();
  const [justSignedOut, setJustSignedOut] = useState(false);
  const signedOut = useCallback(() => setJustSignedOut(true), []);
  const { ask: signOut, signingOut } = useAccountSignOut(signedOut);
  const accountHeading = useRef<TextInstance>(null);
  const version = versionLine(Constants.expoConfig, Platform.OS);
  const large = useLargeText();
  // "Create an account" needs 189 to stay on one line: the pairs stack on phones, and full width at large text.
  const paired = large ? "full" : 189;
  const tickets = useTicketsRow();

  useEffect(() => {
    if (!justSignedOut || state.status !== "signed-out") return;
    return focusOn(accountHeading, () => {
      announceQueued(SIGNED_OUT_ANNOUNCEMENT);
      setJustSignedOut(false);
    });
  }, [justSignedOut, state.status]);

  const signOutButton = (
    <View style={styles.signOut}>
      <Button hug="start" variant="outline" label="Sign out" busy={signingOut} busyLabel="Signing out…" onPress={signOut} />
    </View>
  );

  return (
    <TabScreen title="Me">
      {state.status === "signed-in" ? (
        <View>
          <AppText variant="label" tone="muted">
            Signed in as
          </AppText>
          <AppText selectable style={styles.email}>
            {state.email ?? "your Sheltüh account"}
          </AppText>
          {signOutButton}
        </View>
      ) : state.status === "signed-out" ? (
        // Me has no primary action: the pair is solid and outline, never orange.
        <TabState
          compact
          titleRef={accountHeading}
          title="Your account"
          body="Sign in to save events and follow hosts."
          actions={
            <ButtonPair>
              <Button paired={paired} variant="solid" label="Sign in" onPress={() => router.push(FAN_SIGN_IN)} />
              <Button paired={paired} variant="outline" label="Create an account" onPress={() => router.push(FAN_SIGN_UP)} />
            </ButtonPair>
          }
        />
      ) : state.status === "offline" ? (
        // A stored session that couldn't be refreshed: try again, or sign out without a connection (said as it shows).
        <TabState
          alert
          title="Couldn’t check your sign-in"
          body={OFFLINE_MESSAGE}
          actions={
            <ButtonPair>
              <Button paired={large ? "full" : 180} variant="solid" label="Try again" onPress={() => void retrySession().catch(() => undefined)} />
              <Button
                paired={large ? "full" : 180}
                variant="outline"
                label="Sign out"
                busy={signingOut}
                busyLabel="Signing out…"
                onPress={signOut}
              />
            </ButtonPair>
          }
        />
      ) : state.status === "loading" ? (
        <TabPlaceholder label="Loading your account" />
      ) : null}
      <View style={styles.rows}>
        {tickets.shown ? <MenuRow title="Tickets" detail={tickets.detail} onPress={() => router.push("/tickets")} /> : null}
        {/* App v8 has no Post tab: hosting starts from Me (HO1, "Host on Sheltüh"), the Post screen as it was. */}
        <MenuRow title="Host on Sheltüh" detail="Put your events on Sheltüh" onPress={() => router.push("/post")} />
        <MenuRow title="Door check-in" detail="For hosts and their door staff" onPress={() => router.push("/door")} />
        <MenuRow title="About and legal" onPress={() => router.push("/acknowledgements")} last />
      </View>
      {version ? (
        <AppText variant="metaS" tone="muted" selectable style={styles.version}>
          {version}
        </AppText>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  email: { marginTop: space(0.5) },
  signOut: { marginTop: space(2) },
  // TabScreen's column puts 24 between blocks; the rows and the version line sit 32 below what's above them.
  rows: { marginTop: space(1) },
  version: { marginTop: space(1) },
});

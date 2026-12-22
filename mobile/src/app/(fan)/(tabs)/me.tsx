import Constants from "expo-constants";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { useAccountSignOut } from "~/door/sign-out";
import { useLargeText } from "~/fan/large-text";
import { useMyProfile } from "~/fan/account/useMyProfile";
import { MenuRow } from "~/fan/MenuRow";
import { MemberPhoto } from "~/fan/people/MemberPhoto";
import { MeMenu } from "~/fan/member/MeMenu";
import { FAN_SIGN_IN, FAN_SIGN_UP, useMemberCounts } from "~/fan/member/MemberProvider";
import { TabPlaceholder, TabState } from "~/fan/member/TabState";
import { useMyHost, type MyHostState } from "~/fan/member/useMyHost";
import { TabScreen } from "~/fan/TabScreen";
import { useTicketsRow } from "~/fan/tickets/useTicketsRow";
import { figma, space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { IconButton } from "~/ui/IconButton";
import { versionLine } from "~/ui/version";

/** Said once Sign out has signed out, with focus on "Your account". */
export const SIGNED_OUT_ANNOUNCEMENT = "Signed out";

/**
 * Me (docs/design/app-fan-b1.md §6.7): the fan's account (signed in, its email and Sign out; signed out, Sign in or
 * Create an account; a stored session that can't be refreshed, Try again and still Sign out), the door for hosts
 * and their staff (its own sign-in), About and legal, and the app's version. One Sheltüh account for both: signing
 * out here signs the door out too, with the door's own warning about unsynced let-ins and its wipe
 * (src/door/sign-out.ts). Signed in, the ⋯ beside the title opens App v8's menu (MeMenu: Edit profile, Account with
 * its deletion, Privacy, Help). Sign out is busy while it signs out; once it has, focus goes to "Your account" and
 * "Signed out" is said.
 */
export default function MeScreen() {
  const router = useRouter();
  const { state, retrySession, recheckSession } = useAuth();
  const [justSignedOut, setJustSignedOut] = useState(false);
  const signedOut = useCallback(() => setJustSignedOut(true), []);
  const { ask: signOut, signingOut } = useAccountSignOut(signedOut);
  const accountHeading = useRef<TextInstance>(null);
  const version = versionLine(Constants.expoConfig, Platform.OS);
  const large = useLargeText();
  // "Create an account" needs 189 to stay on one line: the pairs stack on phones, and full width at large text.
  const paired = large ? "full" : 189;
  const tickets = useTicketsRow();
  const counts = useMemberCounts();
  // The account's host application, for Host on Sheltüh's status (App v8 HO5, PE0): read each time Me opens.
  const api = useApiClient();
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state: host, reload: reloadHost } = useMyHost(api, state.status === "signed-in" ? state.userId : null, onSignedOut);
  // The member profile's name and photo, once there is one (an extra: without it, or if it can't be read, the email stands alone).
  const { state: mine, refresh: refreshProfile } = useMyProfile(api);
  const profile = mine.status === "ready" ? mine.profile : null;
  const name = profile?.displayName;
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && state.status === "signed-in") {
      reloadHost();
      if (!wasFocused.current) refreshProfile();
    }
    wasFocused.current = focused;
  }, [focused, state.status, reloadHost, refreshProfile]);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<PressableInstance>(null);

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
    <TabScreen
      title="Me"
      action={state.status === "signed-in" ? <IconButton ref={menuButton} glass={40} icon="more" label="Account menu" onPress={() => setMenu(true)} /> : null}
    >
      <MeMenu visible={menu && state.status === "signed-in"} onClose={() => setMenu(false)} onOpen={(href) => router.push(href)} returnFocusTo={menuButton} />
      {state.status === "signed-in" ? (
        // App v8's profile block (F1), as far as the account has it: the profile's photo or initials (without one, the email's first letter), who's
        // signed in, and the counts. (No Been to or followers: the API has neither for a member.)
        <View>
          {profile ? (
            <MemberPhoto name={profile.displayName} path={profile.hasAvatar ? profile.avatarUrl : undefined} size={88} />
          ) : (
            <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AppText variant="fH2">{(state.email ?? "S").slice(0, 1).toUpperCase()}</AppText>
            </View>
          )}
          {name ? (
            <AppText variant="fH3" style={styles.name}>
              {name}
            </AppText>
          ) : null}
          <AppText variant="label" tone="muted" style={styles.signedInAs}>
            Signed in as
          </AppText>
          <AppText variant={name ? "fBodyM" : "fH3"} selectable style={styles.email}>
            {state.email ?? "your Sheltüh account"}
          </AppText>
          {counts ? (
            <AppText variant="fMonoRegular" tone="muted" style={styles.counts}>
              {`${counts.saved} saved · ${counts.following} following`}
            </AppText>
          ) : null}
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
        <MenuRow title="Host on Sheltüh" detail="Put your events on Sheltüh" badge={hostBadge(host)} onPress={() => router.push("/post")} />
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

/** Host on Sheltüh's status on Me (App v8 HO5): where the account's application stands, once read. */
function hostBadge(host: MyHostState): string | undefined {
  if (host.status !== "host") return undefined;
  if (host.host.status === "pending") return "Under review";
  if (host.host.status === "rejected") return "Not approved";
  return "Approved";
}

const styles = StyleSheet.create({
  // F1's avatar: 88, its corners 16, on the raised grey.
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: figma.raised,
    borderWidth: 1,
    borderColor: figma.glassStroke,
  },
  name: { marginTop: space(2) },
  signedInAs: { marginTop: space(2) },
  email: { marginTop: space(0.5) },
  counts: { marginTop: space(1) },
  signOut: { marginTop: space(2) },
  // TabScreen's column puts 24 between blocks; the rows and the version line sit 32 below what's above them.
  rows: { marginTop: space(1) },
  version: { marginTop: space(1) },
});

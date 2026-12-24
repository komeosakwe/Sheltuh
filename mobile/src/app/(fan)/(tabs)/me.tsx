import Constants from "expo-constants";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { useAccountSignOut } from "~/door/sign-out";
import { useLargeText } from "~/fan/large-text";
import { useMyProfile } from "~/fan/account/useMyProfile";
import { MenuRow, MenuRows } from "~/fan/MenuRow";
import { MeMenu } from "~/fan/member/MeMenu";
import { MeProfile } from "~/fan/member/MeProfile";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "~/fan/member/MemberProvider";
import { TabPlaceholder, TabState } from "~/fan/member/TabState";
import { useSocialCounts } from "~/fan/member/useSocialCounts";
import { useMyHost, type MyHostState } from "~/fan/member/useMyHost";
import { memberShareContent, openShareSheet, SHARE_FAILED_MESSAGE } from "~/fan/share";
import { TabScreen } from "~/fan/TabScreen";
import { useTicketsRow } from "~/fan/tickets/useTicketsRow";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { IconButton } from "~/ui/IconButton";
import { siteUrl } from "~/ui/legal";
import { versionLine } from "~/ui/version";

/** Said once Sign out has signed out, with focus on "Your account". */
export const SIGNED_OUT_ANNOUNCEMENT = "Signed out";

/**
 * Me (App v8 F1): signed in, the account's own page (MeProfile) with F1b's menu under ⋯ (MeMenu: Edit profile, Share
 * profile, Host on Sheltüh, Account, Privacy, Help, Log out). Without a usable session, which App v8 doesn't draw: what's
 * wrong and the way back in, with the tickets on the phone, the door and the legal pages still in reach. One Sheltüh
 * account for both sides: logging out here signs the door out too, with its own warning about unsynced let-ins and
 * its wipe (src/door/sign-out.ts). Once it has, focus goes to "Your account" and "Signed out" is said.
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
  // The account's host application, for Host on Sheltüh's status in the menu (App v8 HO5): read each time Me opens.
  const api = useApiClient();
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state: host, reload: reloadHost } = useMyHost(api, state.status === "signed-in" ? state.userId : null, onSignedOut);
  // The member profile's name and photo, once there is one (an extra: without it, or if it can't be read, the email stands alone).
  const { state: mine, refresh: refreshProfile } = useMyProfile(api);
  const profile = mine.status === "ready" ? mine.profile : null;
  const { counts, refresh: refreshCounts } = useSocialCounts(api, state.status === "signed-in" ? state.userId : null);
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && state.status === "signed-in") {
      reloadHost();
      if (!wasFocused.current) {
        refreshProfile();
        refreshCounts();
      }
    }
    wasFocused.current = focused;
  }, [focused, state.status, reloadHost, refreshProfile, refreshCounts]);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<PressableInstance>(null);

  useEffect(() => {
    if (!justSignedOut || state.status !== "signed-out") return;
    return focusOn(accountHeading, () => {
      announceQueued(SIGNED_OUT_ANNOUNCEMENT);
      setJustSignedOut(false);
    });
  }, [justSignedOut, state.status]);

  // A link others can open: only a profile the account chose to show (Edit profile, Show my profile).
  const shareable = profile?.profileVisible && profile.profileId ? { profileId: profile.profileId, displayName: profile.displayName } : null;
  const share = () => {
    if (!shareable) return;
    openShareSheet(memberShareContent(shareable, siteUrl(""))).catch(() => Alert.alert(SHARE_FAILED_MESSAGE));
  };

  if (state.status === "signed-in") {
    return (
      <>
        <MeProfile
          api={api}
          userId={state.userId}
          email={state.email ?? null}
          profile={profile}
          noProfile={mine.status === "ready" && mine.profile === null}
          counts={counts}
          more={<IconButton ref={menuButton} glass={40} icon="more" label="Account menu" onPress={() => setMenu(true)} />}
          onSignedOut={onSignedOut}
          onRefresh={() => {
            refreshProfile();
            refreshCounts();
          }}
        />
        <MeMenu
          visible={menu}
          onClose={() => setMenu(false)}
          onOpen={(href) => router.push(href)}
          hostStatus={hostBadge(host)}
          onShare={shareable ? share : null}
          onLogOut={signOut}
          returnFocusTo={menuButton}
        />
      </>
    );
  }

  return (
    <TabScreen title="Me">
      {state.status === "signed-out" ? (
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
        <MenuRows>
          {tickets.shown ? <MenuRow title="Tickets" icon="ticket" badge={tickets.detail} onPress={() => router.push("/tickets")} /> : null}
          <MenuRow title="Host on Sheltüh" icon="host" onPress={() => router.push("/post")} />
          <MenuRow title="Door check-in" icon="check" hint="For hosts and their door staff" onPress={() => router.push("/door")} />
          <MenuRow title="About and legal" icon="privacy" onPress={() => router.push("/acknowledgements")} />
        </MenuRows>
      </View>
      {version ? (
        <AppText variant="metaS" tone="muted" selectable style={styles.version}>
          {version}
        </AppText>
      ) : null}
    </TabScreen>
  );
}

/** Where the account's host application stands (App v8 HO5's "Under review"), once read. */
function hostBadge(host: MyHostState): string | undefined {
  if (host.status !== "host") return undefined;
  if (host.host.status === "pending") return "Under review";
  if (host.host.status === "rejected") return "Not approved";
  return "Approved";
}

const styles = StyleSheet.create({
  // TabScreen's column puts 24 between blocks; the rows and the version line sit 32 below what's above them.
  rows: { marginTop: space(1) },
  version: { marginTop: space(1) },
});

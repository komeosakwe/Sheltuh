import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { getMemberProfile } from "~/api/profile";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import { EventTile } from "~/fan/EventTile";
import { FanHeader } from "~/fan/FanHeader";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { TabPlaceholder } from "~/fan/member/TabState";
import { useOpenLink } from "~/fan/open-link";
import { adaptPublicEvent, type MemberProfile } from "~/shared";
import { dark, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { StackTabBar, useTabBarSpace } from "~/ui/TabBar";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { MemberMenu } from "./MemberMenu";
import { MemberPhoto } from "./MemberPhoto";
import { ProfileCover, ProfileLink, ProfileTabs } from "./ProfileParts";

type PersonState = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ready"; person: MemberProfile };

/**
 * A member's profile (App v8 U1), as far as the API has one: the cover with their photo, the name, bio, Instagram and what
 * they're going to, over the tab bar. Report and Block are under ⋯. No banner photo, interests, followers, Follow or Been to
 * (no API). The account's own leads to Edit profile instead.
 */
export function PersonScreen({ profileId }: { profileId: string }) {
  const api = useApiClient();
  const router = useRouter();
  const { state } = useAuth();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  // The page is the signed-in account's to see: without one, SettingsScreen says so.
  if (!api || state.status !== "signed-in") return <SettingsScreen title="Profile" onBack={back}>{null}</SettingsScreen>;
  return (
    <View style={styles.fill}>
      <Person key={profileId} api={api} profileId={profileId} onGone={back} />
      <StackTabBar onOpen={(href) => router.dismissTo(href)} />
    </View>
  );
}

function Person({ api, profileId, onGone }: { api: ApiClient; profileId: string; onGone: () => void }) {
  const [state, setState] = useState<PersonState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getMemberProfile(api, profileId, controller.signal).then(
      (person) => {
        if (!controller.signal.aborted) setState({ status: "ready", person });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState(error instanceof NotFoundError ? { status: "missing" } : { status: "error", message: loadErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [api, profileId, attempt]);
  if (state.status === "loading") return <Bare onBack={onGone}><TabPlaceholder label="Loading their profile" /></Bare>;
  if (state.status === "missing") {
    return <Bare onBack={onGone}><StateMessage title="This profile isn’t available" body="They may have hidden it, or it’s been removed." action={{ label: "Back", onPress: onGone }} /></Bare>;
  }
  if (state.status === "error") {
    return (
      <Bare onBack={onGone}><StateMessage
        alert
        title="Couldn’t load this profile"
        body={state.message}
        action={{
          label: "Try again",
          onPress: () => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          },
        }}
      /></Bare>
    );
  }
  return <Profile api={api} person={state.person} onBack={onGone} />;
}

/** A page with no profile to draw: Back, then what it says. */
function Bare({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <View style={styles.fill}>
      <FanHeader onBack={onBack} />
      <Screen>{children}</Screen>
    </View>
  );
}

function Profile({ api, person, onBack }: { api: ApiClient; person: MemberProfile; onBack: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const tabBarSpace = useTabBarSpace();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const events = useMemo(() => person.upcomingEvents.map(adaptPublicEvent), [person]);
  const { open, error } = useOpenLink();
  const [menu, setMenu] = useState(false);
  const more = useRef<PressableInstance>(null);
  // Two columns 16 apart, as Saved's.
  const tileWidth = (Math.min(width - insets.left - insets.right, 560 + space(4)) - space(4) - space(2)) / 2;
  const { instagramUrl } = person;
  return (
    <>
    <ScrollView testID="person" style={styles.fill} contentContainerStyle={{ paddingBottom: tabBarSpace }}>
      <ProfileCover
        dots
        photo={<MemberPhoto name={person.displayName} path={person.hasAvatar ? person.avatarUrl : undefined} size={88} />}
        onBack={<IconButton glass={40} icon="back" label="Back" onPress={onBack} />}
        more={person.isYou ? null : <IconButton ref={more} glass={40} icon="more" label={`More about ${person.displayName}`} onPress={() => setMenu(true)} />}
      />
      <View style={[styles.column, styles.bio, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        <AppText variant="fH1" accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          {person.displayName}
        </AppText>
        {person.bio ? <AppText variant="fBodyS">{person.bio}</AppText> : null}
        {instagramUrl && person.instagramHandle ? (
          <View style={styles.links}>
            <ProfileLink label="Instagram" name={`@${person.instagramHandle} on Instagram`} onPress={() => open(instagramUrl)} />
          </View>
        ) : null}
        {error ? (
          <AppText variant="fBodyS" tone="danger">
            {error}
          </AppText>
        ) : null}
        {person.isYou ? (
          <View>
            <AppText variant="fBodyS" tone="muted">
              This is how other members see you.
            </AppText>
            <TextLink label="Edit profile" onPress={() => router.push("/settings/profile")} />
          </View>
        ) : null}
      </View>
      <ProfileTabs tall tabs={[{ value: "going", label: `Going · ${events.length}` }]} selected="going" onSelect={() => undefined} />
      <View style={[styles.column, styles.list, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
      {events.length === 0 ? (
        <AppText variant="fBodyS" tone="muted">
          Nothing coming up.
        </AppText>
      ) : (
        <View style={styles.grid}>
          {events.map((event) => (
            <View key={event.id} style={{ width: tileWidth }}>
              <EventTile
                event={event}
                imageUri={api.assetUrl(event.imageUrl)}
                logoUri={api.assetUrl(event.organiserLogoThumbUrl)}
                now={now}
                onPress={() => router.push({ pathname: "/events/[slug]", params: { slug: event.slug } })}
              />
            </View>
          ))}
        </View>
      )}
      </View>
    </ScrollView>
      {person.isYou ? null : (
        <MemberMenu
          visible={menu}
          api={api}
          target={{ profileId: person.profileId }}
          name={person.displayName}
          onClose={() => setMenu(false)}
          onBlocked={onBack}
          returnFocusTo={more}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: dark.background },
  column: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  // U1: 16 under the cover, 8 between the lines and before the tabs.
  bio: { paddingTop: space(2), paddingBottom: space(1), rowGap: space(1) },
  links: { flexDirection: "row" },
  list: { paddingTop: space(1) },
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});

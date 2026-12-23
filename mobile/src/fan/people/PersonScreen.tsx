import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { getMemberProfile } from "~/api/profile";
import { getMemberBeenTo, getMyBeenTo } from "~/api/social";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import { FanHeader } from "~/fan/FanHeader";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { TabPlaceholder } from "~/fan/member/TabState";
import { openOutside, useOpenLink } from "~/fan/open-link";
import { usePagedList } from "~/fan/usePagedList";
import type { MemberFollow, MemberProfile, PublicEvent } from "~/shared";
import { dark, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { EmptyState } from "~/ui/EmptyState";
import { IconButton } from "~/ui/IconButton";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { StackTabBar, useTabBarSpace } from "~/ui/TabBar";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { BeenToList, EventGrid } from "./BeenTo";
import { MemberFollowButton, type FollowProblem } from "./MemberFollowButton";
import { MemberMenu } from "./MemberMenu";
import { MemberPhoto } from "./MemberPhoto";
import { InterestTags, ProfileCover, ProfileLinks, ProfileTabs, type ProfileStat } from "./ProfileParts";

type PersonState = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ready"; person: MemberProfile };

/**
 * A member's profile (App v8 U1): their cover and photo, numbers and Follow, the name, bio, links and interests, then what
 * they're going to and where they've been, over the tab bar. A member who keeps either to themselves has it said there
 * (U2). Report and Block are under ⋯. The account's own leads to Edit profile instead.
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
  const tabBarSpace = useTabBarSpace();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [tab, setTab] = useState<"going" | "been">("going");
  const [follow, setFollow] = useState(person.follow);
  const [followers, setFollowers] = useState(person.followerCount);
  const [problem, setProblem] = useState<FollowProblem | null>(null);
  const first = person.displayName.split(" ")[0] || person.displayName;
  // Their number moves with this account's own follow, until the profile is read again.
  const onFollow = (next: MemberFollow) => {
    const change = Number(next.status === "following") - Number(follow?.status === "following");
    setFollowers((count) => (count === undefined ? undefined : Math.max(0, count + change)));
    setFollow(next);
  };
  const stats: ProfileStat[] = [
    ...(person.beenToCount === undefined ? [] : [{ value: person.beenToCount, label: "been to" }]),
    ...(followers === undefined ? [] : [{ value: followers, label: followers === 1 ? "follower" : "followers" }]),
  ];
  // Always sent by a server that has Been to: without it there's no telling a member who hides theirs, so no tab.
  const hasSocial = person.followerCount !== undefined;
  const { open, error } = useOpenLink(openOutside);
  const [menu, setMenu] = useState(false);
  const more = useRef<PressableInstance>(null);
  return (
    <>
    <ScrollView testID="person" style={styles.fill} contentContainerStyle={{ paddingBottom: tabBarSpace }}>
      <ProfileCover
        cover={person}
        dots
        stats={stats}
        action={follow && !person.isYou ? <MemberFollowButton api={api} profileId={person.profileId} name={person.displayName} follow={follow} onChange={onFollow} onProblem={setProblem} /> : undefined}
        photo={<MemberPhoto name={person.displayName} path={person.hasAvatar ? person.avatarUrl : undefined} size={88} />}
        onBack={<IconButton glass={40} icon="back" label="Back" onPress={onBack} />}
        more={person.isYou ? null : <IconButton ref={more} glass={40} icon="more" label={`More about ${person.displayName}`} onPress={() => setMenu(true)} />}
      />
      <View style={[styles.column, styles.bio, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        <AppText variant="fH1" accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          {person.displayName}
        </AppText>
        {person.bio ? <AppText variant="fBodyS">{person.bio}</AppText> : null}
        <ProfileLinks instagramHandle={person.instagramHandle} spotifyUrl={person.spotifyUrl} links={person.links} onOpen={open} />
        <InterestTags interests={person.interests} />
        {problem ? (
          <View>
            <AppText variant="fBodyS" tone="danger">
              {problem.text}
            </AppText>
            {problem.needsProfile ? <TextLink label="Edit profile" onPress={() => router.push("/settings/profile")} /> : null}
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
      <ProfileTabs
        tall
        tabs={[
          { value: "going", label: person.goingHidden && !person.isYou ? "Going" : `Going · ${person.upcomingEvents.length}` },
          ...(hasSocial ? [{ value: "been" as const, label: person.beenToCount === undefined ? "Been to" : `Been to · ${person.beenToCount.toLocaleString("en-AU")}` }] : []),
        ]}
        selected={tab}
        onSelect={setTab}
      />
      <View style={[styles.column, styles.list, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        {tab === "been" ? (
          person.beenToCount === undefined ? (
            <EmptyState title={`${first} keeps this private`} body="Only they can see the events they’ve been to." />
          ) : (
            <PersonBeenTo api={api} person={person} now={now} />
          )
        ) : person.goingHidden && !person.isYou ? (
          <EmptyState title={`${first} keeps this private`} body="Only they can see the events they’re going to." />
        ) : person.upcomingEvents.length === 0 ? (
          <EmptyState title="Nothing coming up" />
        ) : (
          <EventGrid api={api} events={person.upcomingEvents} now={now} />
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
          followsYou={follow?.followsYou === true}
          onRemoved={() => setFollow((now) => (now ? { ...now, followsYou: false } : now))}
          returnFocusTo={more}
        />
      )}
    </>
  );
}

function PersonBeenTo({ api, person, now }: { api: ApiClient; person: MemberProfile; now: Date }) {
  const { profileId, isYou } = person;
  const load = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      if (!isYou) return getMemberBeenTo(api, profileId, cursor, signal);
      const page = await getMyBeenTo(api, cursor, signal);
      return { ...page, items: page.items.map((item) => item.event) };
    },
    [api, profileId, isYou],
  );
  const list = usePagedList(load, eventKey);
  return <BeenToList api={api} list={list} now={now} empty={<EmptyState title="Nothing here yet" />} />;
}

const eventKey = (event: PublicEvent) => event.eventId;

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: dark.background },
  column: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  // U1: 16 under the cover, 8 between the lines and before the tabs.
  bio: { paddingTop: space(2), paddingBottom: space(1), rowGap: space(1) },
  list: { paddingTop: space(1) },
});

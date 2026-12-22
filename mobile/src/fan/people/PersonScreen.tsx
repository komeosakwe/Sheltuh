import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { getMemberProfile } from "~/api/profile";
import { useApiClient } from "~/api/useApiClient";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import { EventTile } from "~/fan/EventTile";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { TabPlaceholder } from "~/fan/member/TabState";
import { useOpenLink } from "~/fan/open-link";
import { adaptPublicEvent, type MemberProfile } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { MemberMenu } from "./MemberMenu";
import { MemberPhoto } from "./MemberPhoto";

type PersonState = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ready"; person: MemberProfile };

/**
 * A member's profile (App v8 U1), as far as the API has one: photo, name, username, bio, Instagram and what they're
 * going to. Report and Block are under ⋯. No banner, interests, followers or Been to (no API). The account's own
 * leads to Edit profile instead.
 */
export function PersonScreen({ profileId }: { profileId: string }) {
  const api = useApiClient();
  const router = useRouter();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <SettingsScreen title="Profile" onBack={back}>
      {api ? <Person key={profileId} api={api} profileId={profileId} onGone={back} /> : null}
    </SettingsScreen>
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
  if (state.status === "loading") return <TabPlaceholder label="Loading their profile" />;
  if (state.status === "missing") {
    return <StateMessage title="This profile isn’t available" body="They may have hidden it, or it’s been removed." action={{ label: "Back", onPress: onGone }} />;
  }
  if (state.status === "error") {
    return (
      <StateMessage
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
      />
    );
  }
  return <Profile api={api} person={state.person} onBlocked={onGone} />;
}

function Profile({ api, person, onBlocked }: { api: ApiClient; person: MemberProfile; onBlocked: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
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
    <View style={styles.page}>
      <View style={styles.top}>
        <MemberPhoto name={person.displayName} path={person.hasAvatar ? person.avatarUrl : undefined} size={88} />
        <View style={styles.names}>
          <AppText variant="fH3" accessibilityRole="header">
            {person.displayName}
          </AppText>
          {person.username ? (
            <AppText variant="fMono" tone="muted">
              {`@${person.username}`}
            </AppText>
          ) : null}
        </View>
        {person.isYou ? null : <IconButton ref={more} glass={40} icon="more" label={`More about ${person.displayName}`} onPress={() => setMenu(true)} />}
      </View>
      {person.isYou ? (
        <View>
          <AppText variant="fBodyS" tone="muted">
            This is how other members see you.
          </AppText>
          <TextLink label="Edit profile" onPress={() => router.push("/settings/profile")} />
        </View>
      ) : null}
      {person.bio ? <AppText variant="fBodyS">{person.bio}</AppText> : null}
      {instagramUrl && person.instagramHandle ? (
        <View>
          <TextLink label={`@${person.instagramHandle} on Instagram`} hint="Opens in the app" onPress={() => open(instagramUrl)} />
          {error ? (
            <AppText variant="fBodyS" tone="danger">
              {error}
            </AppText>
          ) : null}
        </View>
      ) : null}
      <AppText variant="fH4" accessibilityRole="header">
        {events.length > 0 ? `Going · ${events.length}` : "Going"}
      </AppText>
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
      {person.isYou ? null : (
        <MemberMenu
          visible={menu}
          api={api}
          target={{ profileId: person.profileId }}
          name={person.displayName}
          onClose={() => setMenu(false)}
          onBlocked={onBlocked}
          returnFocusTo={more}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { rowGap: space(2) },
  top: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  names: { flex: 1 },
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});

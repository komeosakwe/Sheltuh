import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { getAttendees } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import { SUSPENDED_PROFILE } from "~/fan/account/EditProfileScreen";
import { useMyProfile } from "~/fan/account/useMyProfile";
import { FeedFooter } from "~/fan/FeedParts";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { usePagedList } from "~/fan/usePagedList";
import type { GoingAttendee } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { StateMessage } from "~/ui/StateMessage";
import { MemberMenu } from "./MemberMenu";
import { MemberPhoto } from "./MemberPhoto";
import { peopleStore } from "./people-store";

const keyOf = (person: GoingAttendee) => person.attendeeId;

/**
 * Who's going (App v8 E6): the faces of the ticket holders who chose to be shown, for a signed-in member with a
 * profile of their own (the API's rule). A tap opens their profile, or for someone who keeps theirs hidden, Report
 * and Block. The Figma draws a sheet; it's a page here, so profiles open from it and come back to it.
 */
export function WhosGoingScreen({ eventId }: { eventId: string }) {
  const api = useApiClient();
  const router = useRouter();
  const { state: auth } = useAuth();
  const { state, reload, refresh } = useMyProfile(api);
  const missing = state.status === "ready" && state.profile === null;
  // Back from making the profile: read it again.
  useFocusEffect(
    useCallback(() => {
      if (missing) refresh();
    }, [missing, refresh]),
  );
  const unconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  return (
    <SettingsScreen title="Who’s going" onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
      {unconfirmed ? (
        <ConfirmEmailState purpose="to see who’s going" />
      ) : state.status === "loading" ? (
        <TabPlaceholder label="Loading who’s going" />
      ) : state.status === "error" ? (
        <StateMessage alert title="Couldn’t load who’s going" body={state.message} action={{ label: "Try again", onPress: reload }} />
      ) : !state.profile ? (
        <StateMessage
          title="Make a profile to see who’s going"
          body="It’s a name, and a bio if you like. You choose whether to join the list."
          action={{ label: "Make a profile", onPress: () => router.push("/settings/profile") }}
        />
      ) : state.profile.suspended ? (
        <StateMessage title="Profile suspended" body={SUSPENDED_PROFILE} />
      ) : api ? (
        <People api={api} eventId={eventId} />
      ) : null}
    </SettingsScreen>
  );
}

function People({ api, eventId }: { api: ApiClient; eventId: string }) {
  const router = useRouter();
  const load = useCallback((cursor: string | null, signal: AbortSignal) => getAttendees(api, eventId, cursor, signal), [api, eventId]);
  const { state, reload, loadMore, remove } = usePagedList(load, keyOf);
  const [chosen, setChosen] = useState<GoingAttendee | null>(null);
  const [menu, setMenu] = useState(false);
  const opener = useRef<HostInstance | null>(null);
  // Someone was blocked on their profile: they're off this list.
  const blocks = useRef(peopleStore.blocks());
  useFocusEffect(
    useCallback(() => {
      if (blocks.current === peopleStore.blocks()) return;
      blocks.current = peopleStore.blocks();
      reload();
    }, [reload]),
  );
  if (state.status === "loading") return <TabPlaceholder label="Loading who’s going" />;
  if (state.status === "error") {
    return state.code === 404 ? (
      <StateMessage title="This list isn’t available" body="The event may have been taken down." />
    ) : (
      <StateMessage alert title="Couldn’t load who’s going" body={state.message} action={{ label: "Try again", onPress: reload }} />
    );
  }
  if (state.items.length === 0 && !state.nextCursor) return <StateMessage title="Nobody to show yet" body="Ticket holders who choose to show they’re going appear here." />;
  return (
    <View style={styles.page}>
      <AppText variant="fBodyS" tone="muted">
        Only people who chose to show they’re going. Tap someone to see their profile.
      </AppText>
      <View style={styles.grid}>
        {state.items.map((person) => (
          <Face
            key={person.attendeeId}
            person={person}
            onPress={(from) => {
              if (person.profileId) {
                router.push({ pathname: "/people/[profileId]", params: { profileId: person.profileId } });
              } else if (person.isYou) {
                router.push("/settings/privacy");
              } else {
                opener.current = from;
                setChosen(person);
                setMenu(true);
              }
            }}
          />
        ))}
      </View>
      {state.nextCursor ? <FeedFooter next="button" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} loadingLabel="Loading more people" /> : null}
      {chosen ? (
        <MemberMenu
          visible={menu}
          api={api}
          target={{ attendeeId: chosen.attendeeId }}
          name={chosen.displayName}
          onClose={() => setMenu(false)}
          onBlocked={() => {
            blocks.current = peopleStore.blocks();
            remove(chosen.attendeeId);
          }}
          returnFocusTo={opener}
        />
      ) : null}
    </View>
  );
}

function Face({ person, onPress }: { person: GoingAttendee; onPress: (from: HostInstance | null) => void }) {
  const self = useRef<HostInstance | null>(null);
  const hint = person.profileId ? "Opens their profile" : person.isYou ? "Opens your privacy settings" : "Their profile is hidden. Opens Report and Block";
  return (
    <Pressable
      ref={(node) => {
        self.current = node;
      }}
      accessibilityRole={person.profileId || person.isYou ? "link" : "button"}
      accessibilityLabel={person.isYou ? `${person.displayName}, you` : person.displayName}
      accessibilityHint={person.isYou && person.profileId ? "Opens your profile" : hint}
      onPress={() => onPress(self.current)}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <MemberPhoto name={person.displayName} path={person.hasAvatar ? person.avatarThumbUrl : undefined} size={53} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { rowGap: space(2) },
  // E6: six 53 squares, 8 apart, in a 358 column.
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  pressed: { opacity: 0.6 },
});

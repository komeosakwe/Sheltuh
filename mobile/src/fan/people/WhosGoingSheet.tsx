import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Pressable, StyleSheet, View, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { getAttendees } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { SUSPENDED_PROFILE } from "~/fan/account/EditProfileScreen";
import { useMyProfile } from "~/fan/account/useMyProfile";
import { FeedFooter } from "~/fan/FeedParts";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { usePagedList } from "~/fan/usePagedList";
import type { GoingAttendee } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Sheet } from "~/ui/Sheet";
import { StateMessage } from "~/ui/StateMessage";
import { MemberMenu } from "./MemberMenu";
import { MemberPhoto } from "./MemberPhoto";

const keyOf = (person: GoingAttendee) => person.attendeeId;

/**
 * Who's going (App v8 E6), a sheet over the event page: the faces of the ticket holders who chose to be shown, for a
 * signed-in member with a profile of their own (the API's rule). A tap opens their profile, or for someone who keeps
 * theirs hidden, Report and Block. Whatever it opens is under the sheet, so the sheet closes first, and is open again on the way back.
 */
export function WhosGoingSheet({
  visible,
  eventId,
  count,
  onClose,
  returnFocusTo,
}: {
  visible: boolean;
  eventId: string;
  /** The event's Who's going count ("113 going"), or null when it isn't shown (fewer than 3). */
  count: number | null;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const router = useRouter();
  // Closed for the page a face opened: open again once this one is back.
  const [away, setAway] = useState(false);
  useFocusEffect(useCallback(() => setAway(false), []));
  const go = (href: Href) => {
    setAway(true);
    router.push(href);
  };
  const moreRef = useRef<(() => void) | null>(null);
  return (
    <Sheet
      visible={visible && !away}
      head="plain"
      title={count === null ? "Who’s going" : `${count.toLocaleString("en-AU")} going`}
      onClose={onClose}
      onEndReached={() => moreRef.current?.()}
      returnFocusTo={returnFocusTo}
    >
      {/* Read each time it opens: someone blocked on their profile is gone on the way back. */}
      {visible ? <Going eventId={eventId} count={count} onOpen={go} moreRef={moreRef} /> : null}
    </Sheet>
  );
}

function Going({ eventId, count, onOpen, moreRef }: { eventId: string; count: number | null; onOpen: (href: Href) => void; moreRef: RefObject<(() => void) | null> }) {
  const api = useApiClient();
  const { state: auth } = useAuth();
  const { state, reload } = useMyProfile(api);
  if (auth.status === "signed-in" && !auth.emailConfirmed) return <ConfirmEmailState purpose="to see who’s going" />;
  if (state.status === "loading") return <TabPlaceholder label="Loading who’s going" />;
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load who’s going" body={state.message} action={{ label: "Try again", onPress: reload }} />;
  }
  if (!state.profile) {
    return (
      <StateMessage
        title="Make a profile to see who’s going"
        body="It’s a name, and a bio if you like. You choose whether to join the list."
        action={{ label: "Make a profile", onPress: () => onOpen("/settings/profile") }}
      />
    );
  }
  if (state.profile.suspended) return <StateMessage title="Profile suspended" body={SUSPENDED_PROFILE} />;
  return api ? <People api={api} eventId={eventId} count={count} onOpen={onOpen} moreRef={moreRef} /> : null;
}

function People({
  api,
  eventId,
  count,
  onOpen,
  moreRef,
}: {
  api: ApiClient;
  eventId: string;
  count: number | null;
  onOpen: (href: Href) => void;
  /** Reads the next page: the sheet calls it as its end nears. */
  moreRef: RefObject<(() => void) | null>;
}) {
  const load = useCallback((cursor: string | null, signal: AbortSignal) => getAttendees(api, eventId, cursor, signal), [api, eventId]);
  const { state, reload, loadMore, remove } = usePagedList(load, keyOf);
  const [chosen, setChosen] = useState<GoingAttendee | null>(null);
  const [menu, setMenu] = useState(false);
  const opener = useRef<HostInstance | null>(null);
  // The sheet reads the next page as its end nears; not after a failed one (that has its own Try again).
  useEffect(() => {
    moreRef.current = state.status === "ready" && state.nextCursor && !state.loadingMore && !state.moreError ? loadMore : null;
    return () => {
      moreRef.current = null;
    };
  }, [moreRef, state, loadMore]);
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
                onOpen({ pathname: "/people/[profileId]", params: { profileId: person.profileId } });
              } else if (person.isYou) {
                onOpen("/settings/profile");
              } else {
                opener.current = from;
                setChosen(person);
                setMenu(true);
              }
            }}
          />
        ))}
      </View>
      {state.loadingMore || state.moreError ? (
        <FeedFooter next="auto" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} loadingLabel="Loading more people" />
      ) : state.nextCursor ? (
        // It loads as the sheet scrolls; pressing it does the same, for a screen reader or a sheet too short to scroll.
        <Pressable accessibilityRole="button" accessibilityLabel="Load more people" hitSlop={{ top: 15, bottom: 15 }} onPress={loadMore}>
          <AppText variant="fBodyS" tone="muted">
            {moreLine(count, state.items.length)}
          </AppText>
        </Pressable>
      ) : null}
      {chosen ? (
        <MemberMenu
          visible={menu}
          api={api}
          target={{ attendeeId: chosen.attendeeId }}
          name={chosen.displayName}
          onClose={() => setMenu(false)}
          onOpen={onOpen}
          onBlocked={() => {
            remove(chosen.attendeeId);
          }}
          returnFocusTo={opener}
        />
      ) : null}
    </View>
  );
}

/** "+ 95 more as you scroll" (E6), or without the number when the count isn't shown. */
export function moreLine(count: number | null, shown: number): string {
  return count !== null && count > shown ? `+ ${(count - shown).toLocaleString("en-AU")} more as you scroll` : "More as you scroll";
}

function Face({ person, onPress }: { person: GoingAttendee; onPress: (from: HostInstance | null) => void }) {
  const self = useRef<HostInstance | null>(null);
  const hint = person.profileId ? "Opens their profile" : person.isYou ? "Opens Edit profile" : "Their profile is hidden. Opens Report and Block";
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

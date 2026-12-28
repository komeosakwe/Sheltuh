import { useFocusEffect, useRouter } from "expo-router";
import { useMemo } from "react";
import { RefreshControl } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { useCachedDoorEvents, type CachedDoorEvents } from "~/door/cached-door-events";
import { DoorEventList } from "~/door/DoorEventList";
import { useOfflineDoor } from "~/door/offline/OfflineDoorProvider";
import { SessionCheck } from "~/door/SessionCheck";
import { NeedsReviewEvents } from "~/door/NeedsReviewEvents";
import { groupDoorEvents, type DoorEvent } from "~/door/picker";
import { useDoorSignOut } from "~/door/sign-out";
import { useDoorEvents, type DoorEventsState } from "~/door/useDoorEvents";
import { useNow } from "~/ui/useNow";
import { formatDayTime, PLATFORM_TIME_ZONE } from "~/shared";
import { usePalette } from "~/theme/palette";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { openSitePage, siteUrl } from "~/ui/legal";

/**
 * The door picker: the events this account can check in now or soon (Sheltüh-ticketed, from 12 hours before
 * the start until the end), grouped On now / Today / Later. An admin also gets Sheltüh-run events.
 */
export default function DoorPickerScreen() {
  const router = useRouter();
  const auth = useAuth();
  const palette = usePalette();
  const isAdmin = auth.state.status === "signed-in" && auth.state.isAdmin;
  const api = useApiClient();
  const now = useNow();
  const { state, reload, refreshIfStale, loadMore } = useDoorEvents(api, isAdmin, now);
  const groups = useMemo(() => (state.status === "ready" ? groupDoorEvents(state.events, now) : []), [state, now]);
  // Without a connection: the list this phone last loaded, said as such.
  const { offline: cached, saved } = useCachedDoorEvents(state);
  const cachedGroups = useMemo(() => (cached ? groupDoorEvents(cached.events, now) : []), [cached, now]);
  const offlineSnapshot = useOfflineDoor()?.snapshot;
  const reviews = offlineSnapshot?.reviews ?? {};
  const reviewEvents = offlineSnapshot?.reviewEvents ?? [];
  // Names for the Needs review section: the list just loaded, then the saved one.
  const known = useMemo(() => {
    const map = new Map<string, DoorEvent>();
    for (const event of saved?.events ?? []) map.set(event.eventId, event);
    if (state.status === "ready") for (const event of state.events) map.set(event.eventId, event);
    return map;
  }, [saved, state]);
  // Warns first if offline let-ins haven't synced; once signed out, wipes this phone's Offline door.
  const { signOut, ready: signOutReady } = useDoorSignOut();
  // Coming back to the list (from an event, or another screen): the doors may have changed.
  useFocusEffect(refreshIfStale);

  return (
    <>
      <AppHeader
        title="Door check-in"
        back={{ label: "Me", onPress: () => router.dismissTo("/me") }}
        action={signOutReady ? { label: "Sign out", onPress: signOut } : undefined}
      />
      <Screen
        refreshControl={
          state.status === "ready" ? (
            <RefreshControl refreshing={state.refreshing} onRefresh={reload} tintColor={palette.foreground} />
          ) : undefined
        }
      >
        <Body
          state={state}
          groups={groups}
          onRetry={reload}
          onLoadMore={loadMore}
          cached={cached}
          cachedGroups={cachedGroups}
          reviews={reviews}
          onOpen={(eventId) => router.push({ pathname: "/door/[eventId]", params: { eventId } })}
        />
        <NeedsReviewEvents
          items={reviewEvents}
          events={known}
          onOpen={(eventId) => router.push({ pathname: "/door/[eventId]/review", params: { eventId } })}
        />
        <TextLink label="About and legal" onPress={() => router.push("/acknowledgements")} />
      </Screen>
    </>
  );
}

function Body({
  state,
  groups,
  onRetry,
  onLoadMore,
  onOpen,
  cached,
  cachedGroups,
  reviews,
}: {
  state: DoorEventsState;
  groups: ReturnType<typeof groupDoorEvents>;
  onRetry: () => void;
  onLoadMore: () => void;
  cached: CachedDoorEvents | null;
  cachedGroups: ReturnType<typeof groupDoorEvents>;
  reviews: Record<string, number>;
  onOpen: (eventId: string) => void;
}) {
  switch (state.status) {
    case "loading":
      return <AppText tone="muted" accessibilityLiveRegion="polite">Loading your events…</AppText>;
    case "not-organiser":
      return (
        <StateMessage
          title="For approved organisers"
          body="Door check-in is for organisers Sheltüh has approved. Apply or check your application on sheltuh.com.au."
          action={{ label: "Open sheltuh.com.au", onPress: () => openSitePage(siteUrl("/dashboard")) }}
        />
      );
    case "session-check":
      return <SessionCheck onValid={onRetry} />;
    case "error":
      return (
        <>
          <StateMessage alert title="Couldn’t load your events" body={state.message} action={{ label: "Try again", onPress: onRetry }} />
          {cached ? (
            <>
              <AppText tone="muted">
                {`Saved on this phone ${formatDayTime(new Date(cached.savedAt).toISOString(), new Date(), PLATFORM_TIME_ZONE)}. It may be out of date.`}
              </AppText>
              {cachedGroups.length > 0 ? (
                <DoorEventList groups={cachedGroups} reviews={reviews} onOpen={(event) => onOpen(event.eventId)} />
              ) : (
                <AppText tone="muted">None of the saved events is open now.</AppText>
              )}
            </>
          ) : null}
        </>
      );
    case "ready":
      return (
        <>
          {groups.length === 0 ? (
            <StateMessage
              title={state.more ? "No doors open in the events read so far" : "No doors open right now"}
              body="Your Sheltüh-ticketed events show here from 12 hours before they start until they end. Pull down to check again."
            />
          ) : (
            <DoorEventList groups={groups} reviews={reviews} onOpen={(event) => onOpen(event.eventId)} />
          )}
          {state.sheltuhRunNeedWebsite ? (
            <AppText tone="muted">
              Sheltüh-run events aren’t shown here: they need your two-step sign-in code. Use the website to enter your code and check in at
              those doors.
            </AppText>
          ) : null}
          {state.more ? (
            <>
              <AppText tone="muted">You have more events than one load reads.</AppText>
              <Button label="Load more events" busyLabel="Loading…" busy={state.loadingMore} onPress={onLoadMore} variant="outline" />
            </>
          ) : null}
          {state.moreError ? (
            <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
              {`Couldn’t load more. ${state.moreError}`}
            </AppText>
          ) : null}
        </>
      );
  }
}

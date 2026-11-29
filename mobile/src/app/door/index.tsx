import { useFocusEffect, useRouter } from "expo-router";
import { useMemo } from "react";
import { RefreshControl } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { DoorEventList } from "~/door/DoorEventList";
import { SessionCheck } from "~/door/SessionCheck";
import { groupDoorEvents } from "~/door/picker";
import { useDoorSignOut } from "~/door/sign-out";
import { useDoorEvents, useNow, type DoorEventsState } from "~/door/useDoorEvents";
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
  // Warns first if offline let-ins haven't synced; once signed out, wipes this phone's Offline door.
  const signOut = useDoorSignOut();
  // Coming back to the list (from an event, or another screen): the doors may have changed.
  useFocusEffect(refreshIfStale);

  return (
    <>
      <AppHeader title="Door check-in" action={{ label: "Sign out", onPress: signOut }} />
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
          onOpen={(eventId) => router.push({ pathname: "/door/[eventId]", params: { eventId } })}
        />
        <TextLink label="Acknowledgements" onPress={() => router.push("/acknowledgements")} />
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
}: {
  state: DoorEventsState;
  groups: ReturnType<typeof groupDoorEvents>;
  onRetry: () => void;
  onLoadMore: () => void;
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
      return <StateMessage alert title="Couldn’t load your events" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
    case "ready":
      return (
        <>
          {groups.length === 0 ? (
            <StateMessage
              title={state.more ? "No doors open in the events read so far" : "No doors open right now"}
              body="Your Sheltüh-ticketed events show here from 12 hours before they start until they end. Pull down to check again."
            />
          ) : (
            <DoorEventList groups={groups} onOpen={(event) => onOpen(event.eventId)} />
          )}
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

import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Alert, RefreshControl } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { DoorEventList } from "~/door/DoorEventList";
import { groupDoorEvents } from "~/door/picker";
import { useDoorEvents, useNow } from "~/door/useDoorEvents";
import { usePalette } from "~/theme/palette";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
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
  const { state, reload } = useDoorEvents(api, isAdmin);
  const now = useNow();
  const groups = useMemo(() => (state.status === "ready" ? groupDoorEvents(state.events, now) : []), [state, now]);

  const signOut = () =>
    Alert.alert("Sign out of Sheltüh?", "You’ll need your email and password to sign in again on this phone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void auth.signOut() },
    ]);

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
        <Body state={state} groups={groups} onRetry={reload} onSignIn={() => void auth.signOut()} onOpen={(eventId) =>
          router.push({ pathname: "/door/[eventId]", params: { eventId } })
        } />
        <TextLink label="Acknowledgements" onPress={() => router.push("/acknowledgements")} />
      </Screen>
    </>
  );
}

function Body({
  state,
  groups,
  onRetry,
  onSignIn,
  onOpen,
}: {
  state: ReturnType<typeof useDoorEvents>["state"];
  groups: ReturnType<typeof groupDoorEvents>;
  onRetry: () => void;
  onSignIn: () => void;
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
    case "signed-out":
      return <StateMessage alert title="You’ve been signed out" body="Sign in again to check people in." action={{ label: "Sign in", onPress: onSignIn }} />;
    case "error":
      return <StateMessage alert title="Couldn’t load your events" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
    case "ready":
      return groups.length === 0 ? (
        <StateMessage
          title="No doors open right now"
          body="Your Sheltüh-ticketed events show here from 12 hours before they start until they end. Pull down to check again."
        />
      ) : (
        <DoorEventList groups={groups} onOpen={(event) => onOpen(event.eventId)} />
      );
  }
}

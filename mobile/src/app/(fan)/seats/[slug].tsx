import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { withRef } from "~/fan/checkout-link";
import { SeatScreen } from "~/fan/seats/SeatScreen";
import { trackingRefs } from "~/fan/tracking-refs";
import { useEvent } from "~/fan/useEvent";
import { usePalette } from "~/theme/palette";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";

/**
 * A seated event's seat picker (`/seats/{slug}`), for the event page's "Choose seats" (not wired to it yet: the event
 * page and BuyBar still open the web's seat page). The event comes from the feed's cache at once (useEvent), then its
 * map and availability.
 *
 * Continue: while seatPickerLook.continueOpensWeb is true, the web's seat page in the in-app browser (with the
 * tracking code the app was opened with). When the native checkout takes a SeatCheckoutRequest, `onContinue` pushes it
 * (the request is already in handoff.ts's store, keyed by event id, so nothing goes in the route's params).
 */
export default function SeatsRoute() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const params = useLocalSearchParams<{ slug: string }>();
  const slug = typeof params.slug === "string" ? params.slug : "";
  const { state, reload } = useEvent(api, slug);
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  if (state.status !== "ready") {
    return (
      <View style={[styles.fill, styles.centre, { backgroundColor: palette.background }]}>
        {state.status === "loading" ? null : state.status === "not-found" ? (
          <StateMessage title="This event isn’t available" body="It may have been taken down, or the link is wrong." action={{ label: "Back", onPress: back }} />
        ) : (
          <StateMessage alert title="Couldn’t load this event" body={state.message} action={{ label: "Try again", onPress: () => reload() }} />
        )}
      </View>
    );
  }
  const event = state.event;
  return (
    <SeatScreen
      api={api}
      event={event}
      now={now}
      onBack={back}
      // The native checkout's route goes here once it takes a SeatCheckoutRequest (seatPickerLook.continueOpensWeb false).
      onContinue={() => undefined}
      onOpenWeb={async () => {
        await WebBrowser.openBrowserAsync(withRef(siteUrl(""), `/events/${event.slug}/seats`, trackingRefs.get(event.id)));
        reload({ silent: true });
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centre: { justifyContent: "center", padding: 16 },
});

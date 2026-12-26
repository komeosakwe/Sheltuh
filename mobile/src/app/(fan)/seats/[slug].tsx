import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { withRef } from "~/fan/checkout-link";
import { openNativeCheckout } from "~/fan/checkout/checkout-draft";
import { seatDraftSelection } from "~/fan/seats/handoff";
import { SeatScreen } from "~/fan/seats/SeatScreen";
import { trackingRefs } from "~/fan/tracking-refs";
import { useEvent } from "~/fan/useEvent";
import { parseTrackingRef } from "~/shared";
import { usePalette } from "~/theme/palette";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";

/**
 * A seated event's seat picker (`/seats/{slug}`): the event page's "Choose seats", or a link to the web's
 * `/events/{slug}/seats` (src/fan/deep-link.ts, with any well-formed `ref`). The event comes from the feed's cache at
 * once (useEvent), then its map and availability. Behind the fan side's sign-in, as the event page is
 * (src/app/(fan)/_layout.tsx).
 *
 * Continue (seatPickerLook.continueOpensWeb false, as shipped): the chosen seats go to the native checkout through
 * handoff.ts seatDraftSelection, with the event's tracking code; the checkout hands back how it ended
 * (seatCheckout.finish), which the picker says as it comes back into view. Nothing goes in a route's params.
 * With the switch on, Continue opens the web's seat page in the in-app browser instead.
 */
export default function SeatsRoute() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const params = useLocalSearchParams<{ slug: string; ref?: string }>();
  const slug = typeof params.slug === "string" ? params.slug : "";
  const linkRef = parseTrackingRef(params.ref);
  const { state, reload } = useEvent(api, slug);
  // Back from the checkout over it: read the event again, quietly, for what's on sale now (as the event page does).
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) reload({ silent: true });
      focusedBefore.current = true;
    }, [reload]),
  );
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const eventId = state.status === "ready" ? state.event.id : null;
  // A link's code (opened straight to the seats): kept for this event, as the event page keeps it.
  useEffect(() => {
    if (eventId && linkRef) trackingRefs.remember(eventId, linkRef);
  }, [eventId, linkRef]);
  // Opened from a link, there's nothing under it: Back goes to the event's own page.
  const back = () => (router.canGoBack() ? router.back() : slug ? router.replace({ pathname: "/events/[slug]", params: { slug } }) : router.replace("/"));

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
      onContinue={(request) => {
        void openNativeCheckout(router, event, seatDraftSelection(request), linkRef ?? trackingRefs.get(event.id));
      }}
      onOpenWeb={async () => {
        await WebBrowser.openBrowserAsync(withRef(siteUrl(""), `/events/${event.slug}/seats`, linkRef ?? trackingRefs.get(event.id)));
        reload({ silent: true });
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centre: { justifyContent: "center", padding: 16 },
});

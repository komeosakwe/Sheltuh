import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useMemo, useState } from "react";
import { AppState, Platform, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { recordOutbound } from "~/api/events";
import { useApiClient } from "~/api/useApiClient";
import { useNow } from "~/ui/useNow";
import { BUY_BAR_HEIGHT, BuyBar } from "~/fan/BuyBar";
import { EventTags } from "~/fan/CategoryTag";
import { ticketTarget, type TicketTarget } from "~/fan/checkout-link";
import { EventImage } from "~/fan/EventImage";
import { factColor } from "~/fan/fact-tone";
import { FanHeader } from "~/fan/FanHeader";
import { RefreshNotice } from "~/fan/FeedParts";
import { useEvent } from "~/fan/useEvent";
import {
  eventZone,
  externalProviderLabel,
  formatEventPageLastEntry,
  formatEventPageWhen,
  formatFeedPriceParts,
  hasEnded,
  parseTrackingRef,
  venueLines,
  zoneLabel,
  type SheltuhEvent,
} from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";

/** The web's fallback names the organiser; the app says "host" (docs/design/app-fan-b1.md §8). */
const ORGANISER_SITE = "the organiser's site";

/**
 * An event (docs/design/app-fan-b1.md §6.3), lite for B1.1: the photo, tags, title, when and where, the
 * all-inclusive price and Get tickets, which opens the web's checkout in an in-app browser (no in-app payment
 * before B4). Shown at once from the feed's copy, then read again. B1.2 adds the rest of the page.
 */
export default function EventScreen() {
  const router = useRouter();
  const api = useApiClient();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const params = useLocalSearchParams<{ slug: string; ref?: string }>();
  const slug = typeof params.slug === "string" ? params.slug : "";
  // A tracking link's code the app was opened with, if it's well formed: passed on to checkout.
  const ref = parseTrackingRef(params.ref);
  const { state, reload } = useEvent(api, slug);
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [scrolled, setScrolled] = useState(false);

  // Back from checkout on Android (Custom Tabs put the app in the background): read the event again, quietly.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") reload({ silent: true });
    });
    return () => subscription.remove();
  }, [reload]);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const event = state.status === "ready" ? state.event : null;
  const target = event ? ticketTarget(event, siteUrl(""), ref, now) : null;

  const open = async (chosen: TicketTarget) => {
    // An external event's tap is counted before its ticket site opens (never waited on, never shown if it fails).
    if (chosen.kind === "external" && api && event) recordOutbound(api, event.id).catch(() => undefined);
    await WebBrowser.openBrowserAsync(chosen.url);
    // iOS: the browser has closed, and the event (what's left, sold out) may have changed. Android resolves as the
    // browser opens: the AppState listener above reads it again on the way back.
    if (Platform.OS !== "android") reload({ silent: true });
  };

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={back} divided={scrolled} />
      {state.status === "ready" && event ? (
        <>
          <ScrollView
            style={styles.fill}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: target ? BUY_BAR_HEIGHT + insets.bottom + space(3) : insets.bottom + space(6) },
            ]}
            onScroll={(scroll) => setScrolled(scroll.nativeEvent.contentOffset.y > 8)}
            scrollEventThrottle={50}
            refreshControl={
              <RefreshControl refreshing={state.refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} />
            }
          >
            <View style={styles.column}>
              {state.refreshError ? <RefreshNotice /> : null}
              <EventDetails event={event} imageUri={api?.assetUrl(event.imageUrl)} now={now} />
            </View>
          </ScrollView>
          {target ? <BuyBar target={target} onOpen={open} /> : null}
        </>
      ) : (
        <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
          <View style={styles.column}>
            <Status state={state} onRetry={reload} onBackToScene={() => router.replace("/")} />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function Status({
  state,
  onRetry,
  onBackToScene,
}: {
  state: ReturnType<typeof useEvent>["state"];
  onRetry: () => void;
  onBackToScene: () => void;
}) {
  const palette = usePalette();
  if (state.status === "not-found") {
    return (
      <StateMessage
        title="This event isn’t available"
        body="It may have been taken down, or the link is wrong."
        action={{ label: "Back to Scene", onPress: onBackToScene }}
      />
    );
  }
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load this event" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
  }
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Loading event" accessibilityState={{ busy: true }} style={styles.placeholder}>
      <View style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: radius.card, backgroundColor: palette.surface }} />
      {bar(24, "30%")}
      {bar(32, "80%")}
      {bar(14, "50%")}
    </View>
  );
}

/** The page's lite content: photo, tags, title, the facts and the price. */
function EventDetails({ event, imageUri, now }: { event: SheltuhEvent; imageUri: string | undefined; now: Date }) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const zone = eventZone(event.timeZone);
  const ended = hasEnded(event, now);
  const venue = venueLines(event);
  const price = event.ticketingMode === "external" ? null : formatFeedPriceParts(event);
  const provider = externalProviderLabel(event);
  return (
    <>
      <EventImage event={event} uri={imageUri} aspect={4 / 3} radius={radius.card} dimmed={ended || event.soldOut === true} />
      <View style={styles.tags}>
        <EventTags event={event} now={now} />
      </View>
      <AppText variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
        {event.title}
      </AppText>
      <View style={styles.facts}>
        <AppText variant="metaM" style={{ color: factColor(fanLook, palette) }}>
          {formatEventPageWhen(event.startsAt, event.endsAt, zone)}
        </AppText>
        <AppText variant="metaM" tone="muted">
          {zoneLabel(zone, event.startsAt, event.state)}
        </AppText>
        {venue.first ? (
          <AppText variant="metaM" tone="muted">
            {venue.first}
          </AppText>
        ) : null}
        {venue.second ? (
          <AppText variant="metaM" tone="muted">
            {venue.second}
          </AppText>
        ) : null}
        {event.lastEntryAt ? (
          <AppText variant="metaM" tone="muted">
            {`Last entry ${formatEventPageLastEntry(event.lastEntryAt, event.startsAt, event.endsAt, zone)}`}
          </AppText>
        ) : null}
      </View>
      {ended ? null : event.ticketingMode === "external" ? (
        <AppText variant="bodyS" tone="muted" style={styles.price}>
          {`Tickets are sold on ${provider === ORGANISER_SITE ? "the host’s site" : provider}.`}
        </AppText>
      ) : price ? (
        <View style={styles.price}>
          <AppText variant="label">{price.amount}</AppText>
          {price.note ? (
            <AppText variant="metaS" tone="muted">
              {price.note}
            </AppText>
          ) : null}
        </View>
      ) : (
        <AppText variant="bodyS" tone="muted" style={styles.price}>
          Tickets aren’t on sale yet.
        </AppText>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space(2), paddingTop: space(1) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  placeholder: { rowGap: space(1.5) },
  tags: { marginTop: space(3) },
  title: { marginTop: space(1.5) },
  facts: { marginTop: space(2), rowGap: space(0.5) },
  price: { marginTop: space(3), rowGap: 2 },
});

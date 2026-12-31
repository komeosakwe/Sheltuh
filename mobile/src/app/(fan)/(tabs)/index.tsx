import { useNavigation, useRouter } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { useShownNow } from "~/ui/useNow";
import { FeedItem } from "~/fan/FeedItem";
import { clusterEvents, comingUpCount, nearbyHeading, regionAround, START_REGION, type EventCluster, type MapRegion } from "~/fan/map/clusters";
import { EventMap } from "~/fan/map/EventMap";
import { FeedSheet, NEARBY_HEIGHT, PEEK_HEIGHT, type SheetSnap } from "~/fan/map/FeedSheet";
import { locateMe } from "~/fan/map/locate";
import { LocateButton, type LocateMode, type LocateNote } from "~/fan/map/LocateButton";
import { useScreenReader } from "~/door/useScreenReader";
import { FeedFooter, FeedPlaceholder, RefreshNotice, SearchEntry } from "~/fan/FeedParts";
import { feedHeading, narrows, NEAR_KM, NO_FILTERS, otherFiltersLine, type EventFilters } from "~/fan/filters";
import { useMember } from "~/fan/member/MemberProvider";
import { SceneFilters } from "~/fan/SceneFilters";
import { requestSearchFocus } from "~/fan/search-focus";
import { useEventFeed, type FeedState } from "~/fan/useEventFeed";
import { sameGroup, samePlace, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { PREFETCH_CARDS, prefetchImages } from "~/ui/image-cache";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { topBarTop } from "~/ui/Screen";
import { useTabBarSpace } from "~/ui/TabBar";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { useTabRetap } from "~/ui/useTabRetap";

/**
 * The map, drawn again only when its own props change: the screen renders again as the sheet moves or a save lands,
 * and the map and its pins are the dearest part of it.
 */
const StillMap = memo(EventMap);

/** What of the tab's navigation ShownMap needs. */
interface FocusNavigation {
  isFocused: () => boolean;
  addListener: (type: "focus" | "blur", listener: () => void) => () => void;
}

/** Whether the tab's screen is on show, kept from its navigation's own events (its isFocused can't be read as it renders). */
function screenShown(navigation: FocusNavigation) {
  let shown = true;
  return {
    shown: () => shown,
    subscribe: (changed: () => void) => {
      const to = (next: boolean) => {
        shown = next;
        changed();
      };
      const stops = [navigation.addListener("focus", () => to(true)), navigation.addListener("blur", () => to(false))];
      shown = navigation.isFocused();
      return () => stops.forEach((stop) => stop());
    },
  };
}

/**
 * The map stays mounted while another tab or page shows (ui/FrozenTab.tsx), and Apple's map goes on reading the phone's
 * location for as long as it's asked to show the person's dot: so only while the map is on screen. Read here, so the
 * rest of the screen isn't drawn again as tabs change; and with no dot to show, nor is this.
 */
const ShownMap = memo(function ShownMap({ showsUser, ...props }: ComponentProps<typeof EventMap>) {
  const navigation = useNavigation<FocusNavigation>();
  const screen = useMemo(() => screenShown(navigation), [navigation]);
  const dot = useSyncExternalStore(screen.subscribe, () => showsUser && screen.shown());
  return <StillMap {...props} showsUser={dot} />;
});

/** The list's side padding (App v8: 16). */
const LIST_PADDING = space(2);
/** How long a scroll down the open feed runs before the Map button gets out of the way. */
export const MAP_BUTTON_HIDE_MS = 1000;
/** The Map button's fade (and 16pt drop) out and back. */
const MAP_BUTTON_FADE_MS = 200;

/**
 * Scene, App v8's map home (C1, C5, C2): a dark map of upcoming events under the search bar and filters, with the
 * For you feed in a sheet over it. Drag the sheet up (or press its grabber) for the whole feed and Map to go back;
 * tap a poster stack to open it out and put its events first (C5). The feed is as before: those under way first;
 * When, Price and Scene filter it; pull to refresh; it reads on as it scrolls; re-tapping the tab scrolls it to the
 * top. The locate-me button (over the map) zooms to where the person is and, pressed again, back out to the events;
 * scrolling down the open feed fades the Map button out after a second, and scrolling up (or the top) brings it back.
 */
export default function SceneScreen() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const tabBarSpace = useTabBarSpace();
  const nowMs = useShownNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [filters, setFilters] = useState<EventFilters>(NO_FILTERS);
  const { state, reload, loadMore } = useEventFeed(api, filters);
  const member = useMember();
  // A pull reads the feed again and, signed in, the saved and followed ids too.
  const refresh = () => {
    reload();
    member.refresh();
  };

  const list = useRef<FlatList<SheltuhEvent>>(null);
  // The tab's re-tap: to the top, animated unless Reduce Motion is on.
  useTabRetap(() => list.current?.scrollToOffset({ offset: 0, animated: !reducedMotion }));

  // The map: where it shows (for its stacks), the tapped stack and where to move to.
  const [region, setRegion] = useState<MapRegion>(START_REGION);
  const [tapped, setTapped] = useState<{ events: SheltuhEvent[] } | null>(null);
  // Where the map was last asked to move: a tapped stack's events, where the person is, or back out.
  const [focus, setFocus] = useState<MapRegion | null>(null);
  const [locate, setLocate] = useState<LocateMode>("idle");
  const [locateNote, setLocateNote] = useState<LocateNote>(null);
  const [showsUser, setShowsUser] = useState(false);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [screenHeight, setScreenHeight] = useState(0);
  const [topBarBottom, setTopBarBottom] = useState(0);

  // One card for an event with several dates, and a pin for each place it's on at.
  const loaded = useMemo(() => (state.status === "ready" ? state.cards : []), [state]);
  const places = useMemo(() => (state.status === "ready" ? state.places : []), [state]);
  // The first few cards' photos and host logos into the cache as soon as the feed arrives; the rest load as they near
  // the screen, so a long feed doesn't cost data for cards nobody scrolls to.
  useEffect(() => {
    if (api) prefetchImages(loaded.slice(0, PREFETCH_CARDS).flatMap((event) => [api.assetUrl(event.imageUrl), api.assetUrl(event.organiserLogoThumbUrl)]));
  }, [api, loaded]);
  const clusters = useMemo(() => clusterEvents(places, region), [places, region]);
  // A tapped stack's events first (C5), then the rest of the feed.
  // By place, not date: more of the feed, or a refresh, can give the tapped pin another date (a sold-out one gives way).
  const leading = useMemo(
    () => (tapped?.events ?? []).flatMap((event) => places.find((item) => item.id === event.id || samePlace(item, event)) ?? []),
    [places, tapped],
  );
  // The tapped place's date is the event's one card then, wherever the feed would have shown another.
  const events = useMemo(
    () => [...leading, ...loaded.filter((event) => !leading.some((other) => other.id === event.id || sameGroup(other, event)))],
    [leading, loaded],
  );
  const refreshing = (state.status === "ready" || state.status === "empty") && state.refreshing;
  const refreshError = state.status === "ready" || state.status === "empty" ? state.refreshError : null;
  const filtersLine = otherFiltersLine(filters);
  const full = snap === "full";

  const count = comingUpCount(loaded.length, state.status === "ready" && state.next !== "end");
  const comingUp = loaded.length > 0 ? `${count} ${loaded.length === 1 ? "event" : "events"} coming up` : "";
  // While the feed is read again from the top there's nothing to match: what was tapped keeps its heading.
  const nearby = leading.length > 0 ? leading : (tapped?.events ?? []);
  const [first] = nearby;
  const title = first && !full ? nearbyHeading(nearby) : feedHeading(filters);
  const line = first
    ? full
      ? `Starting from ${first.title} · ${count} coming up`
      : "Swipe up to keep scrolling"
    : [comingUp, !full && loaded.length > 0 ? "swipe up for all" : ""].filter(Boolean).join(" · ");

  const openStack = useCallback(
    (cluster: EventCluster) => {
      setTapped({ events: cluster.events });
      // One place: nothing to open out, so the map stays where it is.
      const around = cluster.places.length > 1 ? regionAround(cluster.places) : null;
      if (around) setFocus(around);
      setLocate((mode) => (mode === "atMe" ? "idle" : mode));
      setLocateNote(null);
      setSnap("nearby");
      list.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [],
  );
  const clearStack = useCallback(() => {
    setTapped(null);
    setLocateNote(null);
    setSnap((current) => (current === "nearby" ? "peek" : current));
  }, []);
  const changeSnap = useCallback((next: SheetSnap) => setSnap(next), []);

  // Locate me: the first press asks for the permission (never at launch); the region stays in this screen's state.
  const locating = useRef(false);
  const onLocate = useCallback(() => {
    setLocateNote(null);
    if (locate === "atMe") {
      setLocate("idle");
      setFocus({ ...START_REGION });
      return;
    }
    if (locating.current) return;
    locating.current = true;
    setLocate("finding");
    locateMe()
      .then((found) => {
        if (found.status === "found") {
          setShowsUser(true);
          setFocus(found.region);
          setLocate("atMe");
        } else {
          setLocate("idle");
          setLocateNote(found.status);
        }
      })
      .catch(() => {
        setLocate("idle");
        setLocateNote("unavailable");
      })
      .finally(() => {
        locating.current = false;
      });
  }, [locate]);

  // The open feed's Map button: gone a second into a scroll down, back on a scroll up or at the top. Never with a
  // screen reader on (it's how the map comes back), and it fades without the drop with Reduce Motion on.
  const screenReader = useScreenReader();
  const [mapButtonHidden, setMapButtonHidden] = useState(false);
  const lastScrollY = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showMapButton = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    setMapButtonHidden(false);
  }, []);
  useEffect(() => showMapButton, [showMapButton]);
  const onFeedScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      const down = y - lastScrollY.current;
      lastScrollY.current = y;
      if (y <= space(1) || down < -4) showMapButton();
      else if (down > 0 && !hideTimer.current && !screenReader) {
        hideTimer.current = setTimeout(() => setMapButtonHidden(true), MAP_BUTTON_HIDE_MS);
      }
    },
    [showMapButton, screenReader],
  );
  const mapButtonShown = useSharedValue(1);
  useEffect(() => {
    const to = mapButtonHidden && !screenReader ? 0 : 1;
    mapButtonShown.set(reducedMotion ? to : withTiming(to, { duration: MAP_BUTTON_FADE_MS }));
  }, [mapButtonShown, mapButtonHidden, screenReader, reducedMotion]);
  // Worked out here, not in the style: the style runs on the UI thread, where a plain JS function (space) can't be
  // called (on a phone that's a fatal error at launch; the web and Jest run it on the JS thread and never show it).
  const mapButtonDrop = reducedMotion ? 0 : space(2);
  const mapButtonStyle = useAnimatedStyle(() => ({
    opacity: mapButtonShown.value,
    transform: [{ translateY: (1 - mapButtonShown.value) * mapButtonDrop }],
  }));

  // Until the screen is measured, the window's height.
  const window = useWindowDimensions();
  const sheetHeight = Math.max(0, (screenHeight || window.height) - topBarBottom);
  const assetUrl = useCallback((path: string | undefined) => api?.assetUrl(path), [api]);
  // One renderItem for the list, so its cards don't all render again when the screen does.
  const renderItem = useCallback(
    ({ item }: { item: SheltuhEvent }) => (
      <FeedItem
        event={item}
        imageUri={api?.assetUrl(item.imageUrl)}
        logoUri={api?.assetUrl(item.organiserLogoThumbUrl)}
        now={now}
        origin={siteUrl("")}
        onOpen={() => router.push({ pathname: "/events/[slug]", params: { slug: item.slug } })}
        onHost={(organiserId) => router.push({ pathname: "/organisers/[organiserId]", params: { organiserId } })}
      />
    ),
    [api, now, router],
  );

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]} onLayout={(layout) => setScreenHeight(layout.nativeEvent.layout.height)}>
      <ShownMap
        clusters={clusters}
        selectedId={first?.id ?? null}
        focus={focus}
        reducedMotion={reducedMotion}
        showsUser={showsUser}
        onRegion={setRegion}
        onPressCluster={openStack}
        onPressMap={clearStack}
        assetUrl={assetUrl}
      />
      {/* Over the map, above the sheet's top: locate me. */}
      {!full ? (
        <View style={[styles.locate, { bottom: (tapped ? NEARBY_HEIGHT : PEEK_HEIGHT) + space(2), right: space(2) + insets.right }]} pointerEvents="box-none">
          <LocateButton mode={locate} note={locateNote} onPress={onLocate} />
        </View>
      ) : null}
      {sheetHeight > 0 ? (
        <FeedSheet
          snap={snap}
          onSnap={changeSnap}
          nearby={tapped !== null}
          height={sheetHeight}
          // Open, the feed is black edge to edge: behind the top bar and the status bar too (C2).
          above={topBarBottom}
          reducedMotion={reducedMotion}
          title={title}
          lines={[line, first ? "" : filtersLine]}
          notice={refreshError ? <View style={styles.notice}><RefreshNotice /></View> : null}
        >
          {(open) => (
            <FlatList
              ref={list}
              testID="scene-feed"
              scrollEnabled={open}
              onScroll={onFeedScroll}
              scrollEventThrottle={32}
              contentContainerStyle={[
                styles.content,
                { paddingLeft: LIST_PADDING + insets.left, paddingRight: LIST_PADDING + insets.right, paddingBottom: tabBarSpace },
              ]}
              data={events}
              keyExtractor={(event) => event.id}
              renderItem={renderItem}
              ItemSeparatorComponent={Separator}
              ListEmptyComponent={
                <Body state={state} filtered={narrows(filters)} near={filters.area === "near"} onRetry={reload} onClear={() => setFilters(NO_FILTERS)} onLoadMore={loadMore} />
              }
              ListFooterComponent={
                state.status === "ready" && state.events.length > 0 ? (
                  <FeedFooter shape="card" next={state.next} loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} />
                ) : undefined
              }
              onEndReached={() => {
                if (state.status === "ready" && state.next === "auto" && !state.moreError) loadMore();
              }}
              onEndReachedThreshold={1}
              refreshControl={
                state.status === "ready" || state.status === "empty" ? (
                  <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.foreground} colors={[palette.foreground]} />
                ) : undefined
              }
            />
          )}
        </FeedSheet>
      ) : null}
      {/* C1's top bar over the map: the search entry and the filters. */}
      <View
        style={[styles.topBar, { paddingTop: topBarTop(insets.top), paddingLeft: insets.left, paddingRight: insets.right }]}
        pointerEvents="box-none"
        onLayout={(layout) => setTopBarBottom(layout.nativeEvent.layout.y + layout.nativeEvent.layout.height)}
      >
        <View style={styles.inset}>
          <SearchEntry
            onPress={() => {
              requestSearchFocus();
              router.navigate("/search");
            }}
          />
        </View>
        <View style={styles.filters}>
          <SceneFilters filters={filters} onChange={setFilters} now={now} />
        </View>
      </View>
      {/* C2's Map button, over the open feed: back to the map. */}
      {full ? (
        <Animated.View
          testID="map-button"
          style={[styles.mapButtonRow, { bottom: tabBarSpace + space(1) }, mapButtonStyle]}
          pointerEvents={mapButtonHidden ? "none" : "box-none"}
          accessibilityElementsHidden={mapButtonHidden}
          importantForAccessibility={mapButtonHidden ? "no-hide-descendants" : "auto"}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Map"
            accessibilityHint="Shows the map"
            onPress={() => {
              showMapButton();
              setSnap(tapped ? "nearby" : "peek");
            }}
            style={({ pressed }) => [styles.mapButton, pressed && styles.mapButtonPressed]}
          >
            <Icon name="map" size={20} color="#000000" />
            <AppText variant="fBodyMStrong" style={styles.mapButtonText}>
              Map
            </AppText>
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

/** What shows when there are no cards: loading, an error, nothing on, or nothing matching. */
function Body({
  state,
  filtered,
  near,
  onRetry,
  onClear,
  onLoadMore,
}: {
  state: FeedState;
  filtered: boolean;
  /** Near me is on: nothing may simply be nearby. */
  near: boolean;
  onRetry: () => void;
  onClear: () => void;
  onLoadMore: () => void;
}) {
  if (state.status === "loading") return <FeedPlaceholder />;
  if (state.status === "error") {
    return (
      <View style={styles.inset}>
        <StateMessage alert title="Couldn’t load events" body={state.message} action={{ label: "Try again", onPress: onRetry }} />
      </View>
    );
  }
  if (state.status === "empty" || (state.status === "ready" && state.events.length === 0)) {
    return (
      <View style={styles.inset}>
        {filtered ? (
          <StateMessage
            title={near ? "Nothing nearby" : "Nothing matches these filters"}
            body={near ? `Nothing within ${NEAR_KM} km fits. Try another area or day.` : "Try a different day, area or price."}
            action={{ label: "Clear filters", onPress: onClear }}
          />
        ) : (
          <StateMessage title="Nothing on yet" body="New events show up here as hosts add them." />
        )}
        {state.status === "ready" ? (
          // Nothing matched in the pages read so far, but there are more to read.
          <FeedFooter shape="card" next={state.next} loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={onLoadMore} />
        ) : null}
      </View>
    );
  }
  return null;
}

// App v8 (C1/C2): the top bar 48 from the top, its chips 8 under the search bar; in the sheet, posts 24 apart.
const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { width: "100%", maxWidth: 560 + 2 * LIST_PADDING, alignSelf: "center" },
  topBar: { position: "absolute", left: 0, right: 0, top: 0, paddingBottom: space(1) },
  locate: { position: "absolute" },
  inset: { paddingHorizontal: LIST_PADDING },
  filters: { marginTop: space(1) },
  notice: { paddingHorizontal: LIST_PADDING, paddingBottom: space(1) },
  separator: { height: space(3) },
  mapButtonRow: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  mapButton: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
    paddingHorizontal: space(3),
    borderRadius: 8,
    backgroundColor: "#ffffff",
  },
  mapButtonPressed: { backgroundColor: "#e5e5e5" },
  mapButtonText: { color: "#000000" },
});

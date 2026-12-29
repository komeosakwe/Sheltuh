import { useRouter, useScrollToTop } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { useNow } from "~/ui/useNow";
import { FeedItem } from "~/fan/FeedItem";
import { FeedFooter, FeedPlaceholder, RefreshNotice, SearchEntry } from "~/fan/FeedParts";
import { feedHeading, hasFilters, NO_FILTERS, otherFiltersLine, type EventFilters } from "~/fan/filters";
import { useMember } from "~/fan/member/MemberProvider";
import { SceneFilters } from "~/fan/SceneFilters";
import { requestSearchFocus } from "~/fan/search-focus";
import { useEventFeed, type FeedState } from "~/fan/useEventFeed";
import type { SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";
import { useReducedMotion } from "~/ui/useReducedMotion";

/** The list's own side padding: with the card's 8, its image sits 16 from the screen's edge. */
const LIST_PADDING = space(1);

/**
 * Scene: the For you feed (docs/design/app-fan-b1.md §6.2, frames A3 and A8). Upcoming events, those under way
 * first; When, Price and Scene filter it; pull to refresh; it reads on as it scrolls. Re-tapping its tab scrolls
 * back to the top.
 */
export default function SceneScreen() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const nowMs = useNow();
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
  const animateScroll = useRef(!reducedMotion);
  useEffect(() => {
    animateScroll.current = !reducedMotion;
  }, [reducedMotion]);
  const scrollTarget = useRef({
    scrollToOffset: ({ offset }: { offset: number }) => list.current?.scrollToOffset({ offset, animated: animateScroll.current }),
  });
  useScrollToTop(scrollTarget);

  const events = state.status === "ready" ? state.events : [];
  const refreshing = (state.status === "ready" || state.status === "empty") && state.refreshing;
  const refreshError = state.status === "ready" || state.status === "empty" ? state.refreshError : null;
  const filtersLine = otherFiltersLine(filters);

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + space(1) }]}>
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
      <View style={[styles.inset, styles.heading]}>
        {refreshError ? <RefreshNotice /> : null}
        <AppText variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
          {feedHeading(filters)}
        </AppText>
        {filtersLine ? (
          <AppText variant="metaM" tone="muted" style={styles.filtersLine}>
            {filtersLine}
          </AppText>
        ) : null}
      </View>
    </View>
  );

  return (
    <FlatList
      ref={list}
      testID="scene-feed"
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={[styles.content, { paddingLeft: LIST_PADDING + insets.left, paddingRight: LIST_PADDING + insets.right }]}
      data={events}
      keyExtractor={(event) => event.id}
      renderItem={({ item }) => (
        <FeedItem
          event={item}
          imageUri={api?.assetUrl(item.imageUrl)}
          logoUri={api?.assetUrl(item.organiserLogoThumbUrl)}
          now={now}
          origin={siteUrl("")}
          api={api}
          onOpen={() => router.push({ pathname: "/events/[slug]", params: { slug: item.slug } })}
          onHost={(organiserId) => router.push({ pathname: "/organisers/[organiserId]", params: { organiserId } })}
        />
      )}
      ItemSeparatorComponent={Separator}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <Body state={state} filtered={hasFilters(filters)} onRetry={reload} onClear={() => setFilters(NO_FILTERS)} onLoadMore={loadMore} />
      }
      ListFooterComponent={
        state.status === "ready" && state.events.length > 0 ? (
          <FeedFooter next={state.next} loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} />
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
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

/** What shows when there are no cards: loading, an error, nothing on, or nothing matching. */
function Body({
  state,
  filtered,
  onRetry,
  onClear,
  onLoadMore,
}: {
  state: FeedState;
  filtered: boolean;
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
          <StateMessage title="Nothing matches these filters" body="Try a different day or price." action={{ label: "Clear filters", onPress: onClear }} />
        ) : (
          <StateMessage title="Nothing on yet" body="New events show up here as hosts add them." />
        )}
        {state.status === "ready" ? (
          // Nothing matched in the pages read so far, but there are more to read.
          <FeedFooter next={state.next} loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={onLoadMore} />
        ) : null}
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 560 + 2 * LIST_PADDING, alignSelf: "center", paddingBottom: space(4) },
  header: { paddingBottom: space(3) },
  inset: { paddingHorizontal: space(1) },
  filters: { marginTop: space(1.5), marginHorizontal: -LIST_PADDING },
  heading: { marginTop: space(3) },
  filtersLine: { marginTop: space(0.5) },
  separator: { height: space(3) },
});

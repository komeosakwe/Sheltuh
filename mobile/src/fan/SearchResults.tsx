import { useEffect, useRef, type Ref, type RefObject } from "react";
import { AccessibilityInfo, FlatList, RefreshControl, StyleSheet, View, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import type { SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { StateMessage } from "~/ui/StateMessage";
import { EventRow } from "./EventRow";
import { FeedFooter, RefreshNotice } from "./FeedParts";
import { FilterChips } from "./FilterChips";
import { filtersKey, hasFilters, NO_FILTERS, type EventFilters } from "./filters";
import { useEventFeed, type FeedState } from "./useEventFeed";

interface Props {
  api: ApiClient | null;
  /** The words searched for ("" for filters alone). */
  q: string;
  filters: EventFilters;
  now: Date;
  onFiltersChange: (filters: EventFilters) => void;
  onOpen: (event: SheltuhEvent) => void;
  /** Side padding on top of the column's 16 (landscape's safe areas). */
  insetLeft: number;
  insetRight: number;
  listRef?: Ref<FlatList<SheltuhEvent>>;
  /** The Filters button: VoiceOver's focus goes there when the last filter chip, or Clear filters, goes. */
  filtersButton?: RefObject<HostInstance | null>;
}

/** The empty state's heading: "Nothing matches “zine”", "… with these filters", or "Nothing matches these filters". */
export function nothingMatches(q: string, filtered: boolean): string {
  if (!q) return "Nothing matches these filters";
  return filtered ? `Nothing matches “${q}” with these filters` : `Nothing matches “${q}”`;
}

/**
 * What VoiceOver says once a search has settled (the keyboard closing says nothing): the results' first page, or
 * nothing matching. An error says itself (StateMessage).
 */
function settledMessage(state: FeedState, q: string, filtered: boolean): string | null {
  if (state.status === "empty" || (state.status === "ready" && state.events.length === 0)) return `${nothingMatches(q, filtered)}.`;
  if (state.status === "ready") return q ? `Showing results for “${q}”` : "Showing events for these filters";
  return null;
}

/**
 * G3 (docs/design/app-fan-b1.md §6.5): the active filters as removable chips, then the matching events as rows,
 * read on as the list scrolls (Load more after the read cap; the end line). No result counts (API gap 5).
 */
export function SearchResults({ api, q, filters, now, onFiltersChange, onOpen, insetLeft, insetRight, listRef, filtersButton }: Props) {
  const palette = usePalette();
  const { state, reload, loadMore } = useEventFeed(api, filters, q);
  const events = state.status === "ready" ? state.events : [];
  const refreshing = (state.status === "ready" || state.status === "empty") && state.refreshing;
  const refreshError = state.status === "ready" || state.status === "empty" ? state.refreshError : null;
  const filtered = hasFilters(filters);

  // Said once per search (its words and filters), when its first answer is in: not again on a refresh or Load more.
  const searchKey = `${q}\n${filtersKey(filters)}`;
  const message = settledMessage(state, q, filtered);
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!message || announced.current === searchKey) return;
    announced.current = searchKey;
    AccessibilityInfo.announceForAccessibility(message);
  }, [message, searchKey]);

  const clearFilters = () => {
    onFiltersChange(NO_FILTERS);
    // Clear filters goes with them.
    if (filtersButton) focusOn(filtersButton);
  };

  return (
    <FlatList
      ref={listRef}
      testID="search-results"
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={[styles.content, { paddingLeft: space(2) + insetLeft, paddingRight: space(2) + insetRight }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      data={events}
      keyExtractor={(event) => event.id}
      renderItem={({ item, index }) => (
        <EventRow
          event={item}
          imageUri={api?.assetUrl(item.imageUrl)}
          now={now}
          last={index === events.length - 1}
          onPress={() => onOpen(item)}
        />
      )}
      ListHeaderComponent={
        filtered || refreshError ? (
          <View style={styles.header}>
            {filtered ? (
              <View style={styles.chips}>
                <FilterChips filters={filters} onChange={onFiltersChange} afterLast={filtersButton} />
              </View>
            ) : null}
            {refreshError ? <RefreshNotice /> : null}
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <Body state={state} q={q} filtered={filtered} onRetry={reload} onClear={clearFilters} onLoadMore={loadMore} />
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
          <RefreshControl refreshing={refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} />
        ) : undefined
      }
    />
  );
}

/** Three static placeholder rows while the first results load. */
function RowPlaceholders() {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Searching" accessibilityState={{ busy: true }}>
      {[0, 1, 2].map((key) => (
        <View key={key} style={styles.placeholder}>
          <View style={[styles.placeholderImage, { backgroundColor: palette.surface }]} />
          <View style={styles.placeholderText}>
            {bar(14, "40%")}
            {bar(20, "80%")}
            {bar(14, "60%")}
          </View>
        </View>
      ))}
    </View>
  );
}

/** What shows when there are no rows: loading, an error, or nothing matching. */
function Body({
  state,
  q,
  filtered,
  onRetry,
  onClear,
  onLoadMore,
}: {
  state: FeedState;
  q: string;
  filtered: boolean;
  onRetry: () => void;
  onClear: () => void;
  onLoadMore: () => void;
}) {
  if (state.status === "loading") return <RowPlaceholders />;
  if (state.status === "error") return <StateMessage alert title="Couldn’t search" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
  if (state.status === "empty" || (state.status === "ready" && state.events.length === 0)) {
    return (
      <View>
        <StateMessage
          title={nothingMatches(q, filtered)}
          body="Try another word or fewer filters."
          action={filtered ? { label: "Clear filters", onPress: onClear } : undefined}
        />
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
  content: { width: "100%", maxWidth: 560 + 2 * space(2), alignSelf: "center", paddingBottom: space(4) },
  header: { paddingBottom: space(2), rowGap: space(1) },
  // The chips scroll edge to edge, their own padding lining them up with the column.
  chips: { marginHorizontal: -space(2) },
  placeholder: { flexDirection: "row", columnGap: space(2), paddingVertical: space(2), minHeight: 112 },
  placeholderImage: { width: 80, height: 80, borderRadius: radius.control },
  placeholderText: { flex: 1, rowGap: space(1) },
});

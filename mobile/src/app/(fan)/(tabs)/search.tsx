import { useFocusEffect, useRouter, useScrollToTop } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, Pressable, ScrollView, StyleSheet, View, type PressableInstance, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { useNow } from "~/ui/useNow";
import { activeFilterChips } from "~/fan/FilterChips";
import { filtersKey, hasFilters, NO_FILTERS, type EventFilters } from "~/fan/filters";
import { SceneFilters } from "~/fan/SceneFilters";
import { takeSearchFocusRequest, takeSearchSceneRequest } from "~/fan/search-focus";
import { suggestionGroups, type HostSuggestion } from "~/fan/search-groups";
import { SearchField } from "~/fan/SearchField";
import { SearchResults } from "~/fan/SearchResults";
import { StartSuggestions, TypingSuggestions } from "~/fan/SearchSuggestions";
import { useRecentSearches } from "~/fan/useRecentSearches";
import { MIN_QUERY_LENGTH, searchTerm, useSearchSuggestions } from "~/fan/useSearch";
import type { EventCategory, SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { topBarTop } from "~/ui/Screen";
import { useTabBarSpace } from "~/ui/TabBar";
import { useReducedMotion } from "~/ui/useReducedMotion";

/**
 * Search (App v8 C6): the search bar (Cancel beside it while focused) over the same chips as the feed's top bar
 * (filters, Date, Price); below, with the field empty, Recent searches and Browse by type; while typing,
 * suggestions; after Search on the keyboard, a type, a recent search or applied filters, the results. The results
 * stay while the field holds the words searched for, focused or not; once the words are edited, suggestions take
 * their place until the new words are searched for.
 */
export default function SearchScreen() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  const input = useRef<TextInputInstance>(null);
  const filtersButton = useRef<PressableInstance>(null);
  const tabBarSpace = useTabBarSpace();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [filters, setFilters] = useState<EventFilters>(NO_FILTERS);
  /** The words the results are for ("" for filters alone), or null for no results. */
  const [searched, setSearched] = useState<string | null>(null);
  /** The words have been edited since they were searched for: suggestions, not the results. */
  const [edited, setEdited] = useState(false);
  const recent = useRecentSearches();

  const term = searchTerm(text);
  const mode = !edited && searched !== null && term === searched ? "results" : term.length >= MIN_QUERY_LENGTH ? "typing" : "start";
  // Only typing asks for suggestions: results (focused or not) and the empty field never do.
  // With the filters set, so the suggestions are what Search would find.
  const suggestions = useSearchSuggestions(api, mode === "typing" ? text : "", filters);

  // Scene's search entry: once Search is in view, the field focused (a frame on, so the tab has shown).
  useFocusEffect(
    useCallback(() => {
      if (!takeSearchFocusRequest()) return;
      const frame = requestAnimationFrame(() => input.current?.focus());
      return () => cancelAnimationFrame(frame);
    }, []),
  );

  // An event page's "See all" (Similar nearby): that scene's events, as the web's link, with nothing else set.
  useFocusEffect(
    useCallback(() => {
      const category = takeSearchSceneRequest();
      if (!category) return;
      setFilters({ ...NO_FILTERS, category });
      setText("");
      setSearched("");
      setEdited(false);
      setFocused(false);
    }, []),
  );

  // The tab's re-tap: to the top of whichever list shows, animated unless Reduce Motion is on.
  const results = useRef<FlatList<SheltuhEvent>>(null);
  const start = useRef<ScrollViewInstance>(null);
  const animateScroll = useRef(!reducedMotion);
  useEffect(() => {
    animateScroll.current = !reducedMotion;
  }, [reducedMotion]);
  const scrollTarget = useRef({
    scrollToOffset: ({ offset }: { offset: number }) => {
      results.current?.scrollToOffset({ offset, animated: animateScroll.current });
      start.current?.scrollTo({ y: offset, animated: animateScroll.current });
    },
  });
  useScrollToTop(scrollTarget);

  const leaveField = () => {
    setFocused(false);
    input.current?.blur();
    Keyboard.dismiss();
  };

  /** Results for `words` and `withFilters`, or none if there's nothing to search by. */
  const showResults = (words: string, withFilters: EventFilters) => {
    setSearched(words || hasFilters(withFilters) ? words : null);
    setEdited(false);
    leaveField();
  };

  /** Searches for `words` (submitted, a recent search, a host), remembering them. */
  const searchFor = (words: string) => {
    const query = searchTerm(words);
    if (query) recent.add(query);
    setText(query);
    showResults(query, filters);
  };

  const onSubmit = () => {
    if (!term && !hasFilters(filters)) return;
    searchFor(term);
  };

  const onChangeText = (next: string) => {
    setText(next);
    // Cleared (the field's button): no results for the old words (the filters' own, if any), and the field ready
    // for new ones.
    if (next === "") {
      setSearched(hasFilters(filters) ? "" : null);
      setEdited(false);
      input.current?.focus();
    } else if (searchTerm(next) !== searched) {
      setEdited(true);
    }
  };

  const onCancel = () => {
    setText("");
    setSearched(hasFilters(filters) ? "" : null);
    setEdited(false);
    leaveField();
    // Cancel goes as the field is left: VoiceOver's focus moves on to the filter button under the field.
    focusOn(filtersButton);
  };

  /** New filters only if they differ: the same ones again would read the results again. */
  const changeFilters = (next: EventFilters): EventFilters => {
    if (filtersKey(next) === filtersKey(filters)) return filters;
    setFilters(next);
    return next;
  };

  const onScene = (category: EventCategory) => {
    const next = changeFilters({ ...filters, category });
    setText("");
    showResults("", next);
  };

  // B1.2 adds the host page; until then a host's suggestion searches for their name, which finds their events.
  const onHost = (host: HostSuggestion) => searchFor(host.name);

  const onEvent = (event: SheltuhEvent) => {
    if (mode === "typing" && term) recent.add(term);
    router.push({ pathname: "/events/[slug]", params: { slug: event.slug } });
  };

  const onFiltersChange = (next: EventFilters) => {
    const applied = changeFilters(next);
    if (term) recent.add(term);
    setSearched(term || hasFilters(applied) ? term : null);
    setEdited(false);
  };

  /** The results' Clear filters: it goes with the filters, so VoiceOver's focus moves to the filter button. */
  const clearFilters = () => {
    onFiltersChange(NO_FILTERS);
    focusOn(filtersButton);
  };

  const side = { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right };

  return (
    <View style={[styles.screen, { backgroundColor: palette.background }]}>
      <View style={[styles.bar, { paddingTop: topBarTop(insets.top) }]}>
        {/* The tab's heading, for VoiceOver's headings rotor: the field says what the screen is to the eye. */}
        <AppText accessibilityRole="header" style={styles.hiddenHeading}>
          Search
        </AppText>
        <View style={[styles.barRow, side]}>
          <SearchField
            ref={input}
            value={text}
            onChangeText={onChangeText}
            onSubmit={onSubmit}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          {focused ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              accessibilityHint="Clears the search"
              hitSlop={4}
              onPress={onCancel}
              style={({ pressed }) => [styles.cancel, pressed && { backgroundColor: palette.hover }]}
            >
              <AppText variant="fBodySStrong">Cancel</AppText>
            </Pressable>
          ) : null}
        </View>
        <SceneFilters filters={filters} onChange={onFiltersChange} now={now} filtersButton={filtersButton} />
      </View>

      {mode === "results" ? (
        <SearchResults
          listRef={results}
          api={api}
          q={searched ?? ""}
          filters={filters}
          now={now}
          onClearFilters={clearFilters}
          onOpen={onEvent}
          insetLeft={insets.left}
          insetRight={insets.right}
          bottomSpace={tabBarSpace}
        />
      ) : (
        <ScrollView
          ref={start}
          testID="search-start"
          style={styles.screen}
          contentContainerStyle={[styles.body, side, { paddingBottom: tabBarSpace }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View style={styles.column}>
            {mode === "typing" ? (
              <TypingSuggestions
                term={term}
                answered={suggestions.term === term}
                groups={suggestionGroups(term, suggestions.events, recent.recent, now)}
                busy={suggestions.busy}
                error={suggestions.error}
                filtersLine={activeFilterChips(filters).map((chip) => chip.label).join(" · ")}
                onRetry={suggestions.retry}
                api={api}
                now={now}
                onRecent={searchFor}
                onScene={onScene}
                onHost={onHost}
                onEvent={onEvent}
              />
            ) : (
              <StartSuggestions
                recent={recent.recent}
                category={filters.category}
                onRecent={searchFor}
                onRemoveRecent={recent.remove}
                onScene={onScene}
              />
            )}
          </View>
        </ScrollView>
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  // C6: the bar at y48, the chips 8 under it, the first group 24 under them.
  bar: { paddingBottom: space(1), rowGap: space(1) },
  // Kept for screen readers, out of sight: 1pt, clipped, and see-through (not opacity 0, which hides it from them).
  hiddenHeading: { position: "absolute", width: 1, height: 1, overflow: "hidden", color: "transparent" },
  barRow: { width: "100%", maxWidth: 560, alignSelf: "center", flexDirection: "row", alignItems: "center", columnGap: space(1) },
  cancel: { minHeight: 40, minWidth: 40, justifyContent: "center", alignItems: "center", borderRadius: radius.control, paddingHorizontal: space(1) },
  body: { paddingTop: space(2) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
});

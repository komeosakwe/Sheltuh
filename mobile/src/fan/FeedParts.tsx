import { Pressable, StyleSheet, View } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma, radius, space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { fieldStroke, thumbRadius } from "~/ui/fan-look";
import { Icon } from "~/ui/Icon";
import { TextLink } from "~/ui/TextLink";
import type { FeedNext } from "./useEventFeed";

/**
 * Static placeholder feed items (a host row, the card) while the first page loads (two) or the next (one): flat grey
 * shapes, no loader, no shimmer (the owner's 06 D). `label`: what a screen reader hears, said as busy.
 */
export function FeedPlaceholder({ count = 2, label = "Loading events" }: { count?: number; label?: string } = {}) {
  const look = useFanLook();
  const palette = usePalette();
  const bar = (height: number, width: `${number}%` | number) => (
    <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />
  );
  return (
    <View testID="feed-placeholder" accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.placeholders}>
      {Array.from({ length: count }, (_, key) => (
        <View key={key} style={styles.placeholder}>
          <View style={styles.hostPlaceholder}>
            <View style={{ width: 32, height: 32, borderRadius: thumbRadius(look, 32), backgroundColor: palette.surface }} />
            {bar(16, "40%")}
          </View>
          <View style={{ width: "100%", aspectRatio: 2, borderRadius: radius.card, backgroundColor: palette.surface }} />
          {bar(24, 72)}
          {bar(20, "70%")}
          {bar(14, "50%")}
        </View>
      ))}
    </View>
  );
}

/**
 * Static placeholder rows (an 80 box and bars) while a list of rows loads (three) or its next page (one): "Searching",
 * "Loading saved events". Flat grey shapes, no loader, no shimmer (06 D).
 */
export function RowPlaceholders({ label, count = 3 }: { label: string; count?: number }) {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View testID="row-placeholders" accessible accessibilityLabel={label} accessibilityState={{ busy: true }}>
      {Array.from({ length: count }, (_, key) => (
        <View key={key} style={styles.rowPlaceholder}>
          <View style={[styles.rowPlaceholderImage, { backgroundColor: palette.surface }]} />
          <View style={styles.rowPlaceholderText}>
            {bar(14, "40%")}
            {bar(20, "80%")}
            {bar(14, "60%")}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * A refresh that failed, above content that stays: said politely, cleared by the next success. `alert`: something the
 * person just did failed (Share), so it's said at once, as the app's other failures are (iOS has no live regions).
 * `onRetry`: a 48pt Try again beside it, so pulling down (a path gesture, WCAG 2.5.1) isn't the only way to retry.
 */
export function RefreshNotice({ text, alert = false, onRetry }: { text?: string; alert?: boolean; onRetry?: () => void }) {
  const palette = usePalette();
  const shown = text ?? (onRetry ? "Couldn’t refresh." : "Couldn’t refresh. Pull down to try again.");
  useAnnouncement(alert ? shown : null);
  return (
    <View style={styles.notice}>
      {/* Its own element, so the button beside it stays reachable (an accessible parent would swallow it). */}
      <View
        style={styles.noticeLine}
        accessibilityLiveRegion={alert ? "assertive" : "polite"}
        accessibilityRole={alert ? "alert" : undefined}
        accessible
        accessibilityLabel={shown}
      >
        <Icon name="alert" size={20} color={palette.muted} />
        <AppText variant="bodyS" tone="muted" style={styles.noticeText}>
          {shown}
        </AppText>
      </View>
      {onRetry ? <TextLink role="button" label="Try again" onPress={() => onRetry()} /> : null}
    </View>
  );
}

/**
 * The list's end: the next page loading (one more placeholder in the list's own shape, 06 D: no spinner), Load more,
 * the end line, or the next page's error.
 */
export function FeedFooter({
  next,
  loadingMore,
  moreError,
  onLoadMore,
  loadingLabel = "Loading more events",
  shape = "row",
}: {
  /** What the placeholder is said as (busy) while the next page loads. */
  loadingLabel?: string;
  /** The list's items: the feed's cards, or rows (the default). */
  shape?: "card" | "row";
  next: FeedNext;
  loadingMore: boolean;
  moreError: string | null;
  onLoadMore: () => void;
}) {
  let body;
  if (loadingMore) body = shape === "card" ? <FeedPlaceholder count={1} label={loadingLabel} /> : <RowPlaceholders count={1} label={loadingLabel} />;
  else if (moreError) {
    body = (
      <View style={styles.moreError} accessibilityRole="alert">
        <AppText variant="bodyS" tone="muted" style={styles.centred}>
          Couldn’t load more.
        </AppText>
        <Button hug variant="outline" label="Try again" onPress={onLoadMore} />
      </View>
    );
  } else if (next === "button") body = <Button hug variant="outline" label="Load more" onPress={onLoadMore} />;
  else if (next === "end") {
    body = (
      <AppText variant="metaS" tone="muted" style={styles.centred}>
        That’s everything for now.
      </AppText>
    );
  } else body = null;
  return <View style={styles.footer}>{body}</View>;
}

/** App v8's search bar words. */
export const SEARCH_PLACEHOLDER = "Events, artists, venues";

/** Looks like the search field (its resting stroke: FanLook.fieldStroke) and opens Search, its field focused (src/fan/search-focus.ts). */
export function SearchEntry({ onPress }: { onPress: () => void }) {
  const palette = usePalette();
  const fanLook = useFanLook();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search events"
      accessibilityHint="Opens search"
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.search,
        { backgroundColor: pressed ? palette.hover : figma.glass, ...fieldStroke(fanLook, palette, false) },
      ]}
    >
      <Icon name="search" size={20} color={palette.muted} />
      <AppText variant="fBodyS" tone="muted" numberOfLines={1} style={styles.searchText}>
        {SEARCH_PLACEHOLDER}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  placeholders: { rowGap: space(3) },
  rowPlaceholder: { flexDirection: "row", columnGap: space(2), paddingVertical: space(2), minHeight: 112 },
  rowPlaceholderImage: { width: 80, height: 80, borderRadius: radius.control },
  rowPlaceholderText: { flex: 1, rowGap: space(1) },
  placeholder: { padding: space(1), rowGap: space(1) },
  hostPlaceholder: { minHeight: 48, flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  notice: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  noticeLine: { flex: 1, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingVertical: space(1) },
  noticeText: { flex: 1 },
  footer: { paddingTop: space(4), alignItems: "stretch" },
  moreError: { rowGap: space(1) },
  centred: { textAlign: "center" },
  // App v8's `Search bar`: 40 tall, radius 8, 16 in, the icon 8 from the words. Its touch area reaches 48.
  search: {
    minHeight: 40,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space(2),
    columnGap: space(1),
  },
  searchText: { flex: 1 },
});

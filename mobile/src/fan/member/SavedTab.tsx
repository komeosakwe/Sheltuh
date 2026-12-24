import { useIsFocused, useRouter, useScrollToTop } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, RefreshControl, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OFFLINE_MESSAGE } from "~/api/client";
import type { SavedEvent } from "~/api/member";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { hasEnded, isOpenThisWeekend } from "~/shared";
import { Chip } from "~/ui/Chip";
import { topBarTop } from "~/ui/Screen";
import { useTabBarSpace } from "~/ui/TabBar";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { EventTile } from "../EventTile";
import { useLargeText } from "../large-text";
import { FeedFooter, RefreshNotice, RowPlaceholders } from "../FeedParts";
import { ConfirmEmailState } from "./ConfirmEmailState";
import { FollowedHosts } from "./FollowedHosts";
import { FAN_SIGN_IN, FAN_SIGN_UP, useMember } from "./MemberProvider";
import { TabState } from "./TabState";
import { useSavedEvents, type SavedState } from "./useSavedEvents";

type Shelf = "upcoming" | "past" | "hosts";

/**
 * Saved (App v8 S1): "Saved" over "Only you see this", the Coming up, Hosts and Past chips (each with its count once every
 * page is read), then the saved events as a two-column grid of event tiles (24 between rows, 16 between columns),
 * newest saved first; the Hosts chip lists the hosts followed instead (FollowedHosts, read when it's chosen, and
 * there even when the saved events couldn't be read). Each tile has its Save at its foot. The hearts are outlines (S1): everything here is saved. Unsaving fades the tile but keeps the row until the tab is left (it's read again on coming
 * back) or refreshed, so a mis-tap is undone by tapping again. Each page's events are marked saved (the saved ids
 * may be older, or not read yet), and the ids are read again each time the tab comes into view, so a row's
 * bookmark shows what's saved. Signed out: sign in or create an account.
 */
export function SavedTab() {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const large = useLargeText();
  const { state: auth, recheckSession, retrySession } = useAuth();
  const member = useMember();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const account = auth.status === "signed-in" ? auth.userId : null;
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state, reload, loadMore } = useSavedEvents(api, account, onSignedOut, member.markSaved);

  // Coming back to the tab reads the list again: rows unsaved while here go, events saved elsewhere come. Each time
  // it comes into view (the first time too), the saved ids are read again (once at a time: a read out is shared).
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  const refreshIds = member.refresh;
  useEffect(() => {
    if (focused) refreshIds();
    if (focused && !wasFocused.current) reload();
    wasFocused.current = focused;
  }, [focused, reload, refreshIds]);

  const list = useRef<FlatList<SavedEvent>>(null);
  const animateScroll = useRef(!reducedMotion);
  useEffect(() => {
    animateScroll.current = !reducedMotion;
  }, [reducedMotion]);
  const scrollTarget = useRef({
    scrollToOffset: ({ offset }: { offset: number }) => list.current?.scrollToOffset({ offset, animated: animateScroll.current }),
  });
  useScrollToTop(scrollTarget);

  const tabBarSpace = useTabBarSpace();
  // Two columns 16 apart in the 16-padded column (171 each at a 390 width); an odd last tile keeps its width.
  const { width: windowWidth } = useWindowDimensions();
  const tileWidth = (Math.min(windowWidth - insets.left - insets.right, 560 + space(4)) - space(4) - space(2)) / 2;
  const [shelf, setShelf] = useState<Shelf>("upcoming");
  const ready = account && state.status === "ready" ? state : null;
  const all = ready ? ready.items : [];
  const past = all.filter((item) => hasEnded(item.event, now));
  const upcoming = all.filter((item) => !hasEnded(item.event, now));
  const items = shelf === "hosts" ? [] : shelf === "past" ? past : upcoming;
  // An unconfirmed email reads neither list, so there's nothing to choose between.
  const chips = account !== null && (state.status === "ready" || (state.status === "error" && !state.unverified));
  const hosts = member.counts?.following ?? 0;
  // The counts are only sure once there's no page left to read.
  const counted = ready !== null && ready.nextCursor === null;
  // The count is the followed ids', the shelf its own read: the ids are read again with it, so the two agree when a host
  // was followed or unfollowed elsewhere.
  const showHosts = () => {
    setShelf("hosts");
    refreshIds();
  };
  const refresh = () => {
    reload();
    member.refresh();
  };

  const header = (
    // S1: the header 8 under a 42 status bar: 2 under the top bar line (topBarTop).
    <View style={[styles.header, { paddingTop: topBarTop(insets.top) + 2 }]}>
      <View style={styles.title}>
        <AppText variant="fDisplay" accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          Saved
        </AppText>
        <AppText variant="fMono" tone="muted">
          {savedLine(counted && shelf === "upcoming" ? upcoming.filter((item) => isOpenThisWeekend(item.event, now)).length : 0)}
        </AppText>
      </View>
      {chips ? (
        <View style={styles.shelves} accessibilityRole="radiogroup" accessibilityLabel="Show">
          <Chip
            quiet
            kind="option"
            label={counted && upcoming.length > 0 ? `Coming up · ${upcoming.length}` : "Coming up"}
            selected={shelf === "upcoming"}
            onPress={() => setShelf("upcoming")}
          />
          <Chip quiet kind="option" label={hosts > 0 ? `Hosts · ${hosts}` : "Hosts"} selected={shelf === "hosts"} onPress={showHosts} />
          <Chip quiet kind="option" label={counted && past.length > 0 ? `Past · ${past.length}` : "Past"} selected={shelf === "past"} onPress={() => setShelf("past")} />
        </View>
      ) : null}
      {ready?.refreshError && shelf !== "hosts" ? <RefreshNotice onRetry={refresh} /> : null}
    </View>
  );

  let body: ReactNode = null;
  if (auth.status === "signed-out") {
    body = (
      <TabState
        title="Sign in to see what you’ve saved"
        body="Save events from Scene and they’ll show up here."
        actions={
          // "Create an account" needs 189 to stay on one line: the pair stacks on phones.
          <ButtonPair>
            <Button paired={large ? "full" : 189} variant="signal" label="Sign in" onPress={() => router.push(FAN_SIGN_IN)} />
            <Button paired={large ? "full" : 189} variant="outline" label="Create an account" onPress={() => router.push(FAN_SIGN_UP)} />
          </ButtonPair>
        }
      />
    );
  } else if (auth.status === "offline") {
    body = (
      <TabState
        alert
        title="Couldn’t load what you’ve saved"
        body={OFFLINE_MESSAGE}
        actions={<Button hug size="m" variant="outline" label="Try again" onPress={() => void retrySession().catch(() => undefined)} />}
      />
    );
  } else if (!account) {
    body = <RowPlaceholders label="Loading saved events" />;
  } else if (shelf === "hosts" && chips && api) {
    body = <FollowedHosts key={account} api={api} onBrowse={() => router.navigate("/")} />;
  } else {
    body = <Body state={state} shelf={shelf === "past" ? "past" : "upcoming"} onRetry={reload} onBrowse={() => router.navigate("/")} />;
  }

  return (
    <FlatList
      ref={list}
      testID="saved-list"
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={[styles.content, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right, paddingBottom: tabBarSpace }]}
      data={items}
      numColumns={2}
      columnWrapperStyle={styles.gridRow}
      keyExtractor={(item) => item.event.id}
      renderItem={({ item }) => (
        <View style={{ width: tileWidth }}>
          <EventTile
            listed
            event={item.event}
            imageUri={api?.assetUrl(item.event.imageUrl)}
            logoUri={api?.assetUrl(item.event.organiserLogoThumbUrl)}
            now={now}
            onPress={() => router.push({ pathname: "/events/[slug]", params: { slug: item.event.slug } })}
          />
        </View>
      )}
      ListHeaderComponent={header}
      // M3: a state sits 68 under the header (the Figma's empty state at 240 from the top).
      ListEmptyComponent={<View style={shelf === "hosts" ? undefined : styles.state}>{body}</View>}
      ListFooterComponent={
        ready && items.length > 0 ? (
          <FeedFooter next={ready.nextCursor ? "auto" : "end"} loadingMore={ready.loadingMore} moreError={ready.moreError} onLoadMore={loadMore} />
        ) : undefined
      }
      onEndReached={() => {
        if (ready?.nextCursor && !ready.moreError) loadMore();
      }}
      onEndReachedThreshold={1}
      refreshControl={
        ready ? <RefreshControl refreshing={ready.refreshing} onRefresh={refresh} tintColor={palette.foreground} colors={[palette.foreground]} /> : undefined
      }
    />
  );
}

/** The line under "Saved" (S1): "Only you see this · 3 of these are on this weekend", once every page is read. */
export function savedLine(thisWeekend: number): string {
  if (thisWeekend === 0) return "Only you see this";
  return `Only you see this · ${thisWeekend} of these ${thisWeekend === 1 ? "is" : "are"} on this weekend`;
}

/** A signed-in account's list when it has no rows: loading, an error, an unconfirmed email, or nothing saved. */
function Body({ state, shelf, onRetry, onBrowse }: { state: SavedState; shelf: Exclude<Shelf, "hosts">; onRetry: () => void; onBrowse: () => void }) {
  if (state.status === "loading") return <RowPlaceholders label="Loading saved events" />;
  if (state.status === "error") {
    if (state.unverified) return <ConfirmEmailState purpose="to see your saved events" />;
    return (
      <TabState alert title="Couldn’t load what you’ve saved" body={state.message} actions={<Button hug size="m" variant="outline" label="Try again" onPress={onRetry} />} />
    );
  }
  if (shelf === "past" && state.status === "ready" && state.items.length > 0) {
    return <TabState icon="saved" title="Nothing past yet" body="Saved events that have happened show up here." />;
  }
  return (
    <TabState
      icon="saved"
      title="Nothing saved yet"
      body="Tap the heart on any event to keep it here. Only you can see this list."
      actions={<Button hug size="m" variant="outline" label="Explore events" onPress={onBrowse} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  // S1: the title block (8 between "Saved" and its line), 16 to the chips, 16 to the grid.
  header: { rowGap: space(2), paddingBottom: space(2) },
  title: { rowGap: space(1) },
  shelves: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  state: { paddingTop: 68 },
  gridRow: { columnGap: space(2), marginBottom: space(3) },
});

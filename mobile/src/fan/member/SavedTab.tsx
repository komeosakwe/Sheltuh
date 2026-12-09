import { useIsFocused, useRouter, useScrollToTop } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OFFLINE_MESSAGE } from "~/api/client";
import type { SavedEvent } from "~/api/member";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { EventRow } from "../EventRow";
import { useLargeText } from "../large-text";
import { FeedFooter, RefreshNotice, RowPlaceholders } from "../FeedParts";
import { SaveButton } from "../SaveButton";
import { ConfirmEmailState } from "./ConfirmEmailState";
import { FAN_SIGN_IN, FAN_SIGN_UP, useMember } from "./MemberProvider";
import { TabState } from "./TabState";
import { useSavedEvents, type SavedState } from "./useSavedEvents";

/**
 * Saved (docs/design/app-fan-b1.md §6.8): the account's saved events, newest saved first, each row with its Save
 * beside it. Unsaving here flips the bookmark but keeps the row until the tab is left (it's read again on coming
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

  const ready = account && state.status === "ready" ? state : null;
  const items = ready ? ready.items : [];
  const refresh = () => {
    reload();
    member.refresh();
  };

  const header = (
    // 24 to a state's heading; 8 to the first row, whose own 16 of padding makes it 24 to the photo.
    <View style={[styles.header, { paddingTop: insets.top + space(1), paddingBottom: items.length > 0 ? space(1) : space(3) }]}>
      <AppText variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
        Saved
      </AppText>
      {ready?.refreshError ? <RefreshNotice onRetry={refresh} /> : null}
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
        actions={<Button hug="start" label="Try again" onPress={() => void retrySession().catch(() => undefined)} />}
      />
    );
  } else if (!account) {
    body = <RowPlaceholders label="Loading saved events" />;
  } else {
    body = <Body state={state} onRetry={reload} onBrowse={() => router.navigate("/")} />;
  }

  return (
    <FlatList
      ref={list}
      testID="saved-list"
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={[styles.content, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}
      data={items}
      keyExtractor={(item) => item.event.id}
      renderItem={({ item, index }) => (
        <EventRow
          event={item.event}
          imageUri={api?.assetUrl(item.event.imageUrl)}
          now={now}
          last={index === items.length - 1}
          onPress={() => router.push({ pathname: "/events/[slug]", params: { slug: item.event.slug } })}
          trailing={<SaveButton eventId={item.event.id} title={item.event.title} />}
        />
      )}
      ListHeaderComponent={header}
      ListEmptyComponent={body}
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

/** A signed-in account's list when it has no rows: loading, an error, an unconfirmed email, or nothing saved. */
function Body({ state, onRetry, onBrowse }: { state: SavedState; onRetry: () => void; onBrowse: () => void }) {
  if (state.status === "loading") return <RowPlaceholders label="Loading saved events" />;
  if (state.status === "error") {
    if (state.unverified) return <ConfirmEmailState purpose="to see your saved events" />;
    return (
      <TabState alert title="Couldn’t load what you’ve saved" body={state.message} actions={<Button hug="start" label="Try again" onPress={onRetry} />} />
    );
  }
  return (
    <TabState
      title="Nothing saved yet"
      body="Tap the bookmark on any event to keep it here."
      actions={<Button hug="start" label="Browse Scene" onPress={onBrowse} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center", paddingBottom: space(4) },
  header: { rowGap: space(1) },
});

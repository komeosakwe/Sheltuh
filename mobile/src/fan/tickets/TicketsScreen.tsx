import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, type ReactElement, type ReactNode } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { accountOf, useAuth } from "~/auth/AuthProvider";
import { formatDayTime, type MyTicketItem, type MyTicketSection } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { StateMessage } from "~/ui/StateMessage";
import { FanHeader } from "../FanHeader";
import { FeedFooter, RefreshNotice, RowPlaceholders } from "../FeedParts";
import { ConfirmEmailState } from "../member/ConfirmEmailState";
import { TabState } from "../member/TabState";
import { CachedNotice } from "./CachedNotice";
import { deviceTicketsCache } from "./device";
import { REFRESH_AFTER_MS } from "./load";
import { TicketRow } from "./TicketRow";
import { cachedListNotice, listAnnouncement, LOAD_TICKETS_FAILED, NO_TICKETS_BODY, NO_TICKETS_TITLE } from "./ticket-words";
import type { TicketsCache } from "./tickets-cache";
import { chooseTicket } from "./tickets-store";
import { useMyTickets } from "./useMyTickets";

type Row = { kind: "heading"; section: MyTicketSection; count: number; first: boolean } | { kind: "item"; item: MyTicketItem; last: boolean };

function rowsOf(items: MyTicketItem[], counts: { upcoming: number; past: number }): Row[] {
  const rows: Row[] = [];
  for (const section of ["upcoming", "past"] as const) {
    const inSection = items.filter((item) => item.section === section);
    const count = counts[section];
    if (count === 0 && inSection.length === 0) continue;
    rows.push({ kind: "heading", section, count, first: rows.length === 0 });
    inSection.forEach((item, index) => rows.push({ kind: "item", item, last: index === inSection.length - 1 }));
  }
  return rows;
}

/** A row's key: its place, never an order or transfer id (ids are credentials, kept out of the view tree). */
function rowKey(row: Row, index: number): string {
  return row.kind === "heading" ? `heading:${row.section}` : `row:${index}`;
}

/**
 * Me → Tickets (docs/design/app-fan-b4.md §6.7): the account's orders and received tickets, Upcoming then Past, a page
 * at a time, pulled to refresh and read again on coming back after 30 s. The phone's saved copy shows at once and
 * when Sheltüh can't be reached (said, with when it was saved). The API decides whether the email is confirmed
 * (the session's own flag can be stale): its 403 asks to confirm first;
 * signed out, it goes back to Me. A tap holds the ticket in memory (never a route param) and opens it.
 */
export function TicketsScreen({ cache = deviceTicketsCache() }: { cache?: TicketsCache }) {
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { state: auth, recheckSession, retrySession } = useAuth();
  const account = accountOf(auth);
  const enabled = auth.status === "signed-in" || auth.status === "offline";
  const onSignedOut = useCallback(() => void recheckSession().catch(() => undefined), [recheckSession]);
  const { state, reload, loadMore, lastReadAt } = useMyTickets(api, account, cache, { enabled, onSignedOut });

  const back = useCallback(() => (router.canGoBack() ? router.back() : router.replace("/me")), [router]);

  // Signed out (a 401 the session check confirmed, or a sign-out elsewhere): back to Me, which says so.
  useEffect(() => {
    if (auth.status === "signed-out") back();
  }, [auth.status, back]);

  // Coming back after 30 s reads it again.
  const focused = useIsFocused();
  useEffect(() => {
    const last = lastReadAt();
    if (focused && last !== null && Date.now() - last > REFRESH_AFTER_MS) reload();
  }, [focused, lastReadAt, reload]);

  // One announcement per read that lands.
  const loads = state.status === "ready" ? state.loads : 0;
  const counts = state.status === "ready" ? state.counts : null;
  // A read that changes nothing (coming back to the screen) isn't said again.
  const announced = useRef({ loads: 0, words: "" });
  useEffect(() => {
    if (loads <= announced.current.loads || !counts) return;
    const words = listAnnouncement(counts);
    const repeat = words === announced.current.words;
    announced.current = { loads, words };
    if (!repeat) announceQueued(words);
  }, [loads, counts]);

  const ready = state.status === "ready" ? state : null;
  const rows = useMemo(() => (ready ? rowsOf(ready.items, ready.counts) : []), [ready]);
  const retry = auth.status === "offline" ? () => void retrySession().catch(() => undefined) : reload;

  const open = (item: MyTicketItem) => {
    chooseTicket(account, item);
    router.push("/tickets/view");
  };

  let notice: ReactNode = null;
  if (ready?.refreshError || (ready && auth.status === "offline")) {
    notice =
      ready.cachedAt !== null ? (
        <CachedNotice text={cachedListNotice(formatDayTime(new Date(ready.cachedAt).toISOString()), ready.refreshError !== null && auth.status !== "offline")} onRetry={retry} />
      ) : (
        <RefreshNotice onRetry={retry} />
      );
  }

  const header = (
    <View style={[styles.header, { paddingBottom: rows.length > 0 ? 0 : space(3) }]}>
      <AppText variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
        Tickets
      </AppText>
      {notice}
    </View>
  );

  let body: ReactElement | undefined;
  if (state.status === "loading") body = <RowPlaceholders label="Loading your tickets" />;
  else if (state.status === "error") {
    body = state.failure.unverified ? (
      <ConfirmEmailState purpose="to see your tickets" />
    ) : (
      <StateMessage
        alert
        title={LOAD_TICKETS_FAILED}
        body={auth.status === "offline" ? OFFLINE_MESSAGE : state.failure.message}
        action={{ label: "Try again", onPress: retry }}
      />
    );
  } else if (ready && rows.length === 0) {
    body = (
      <TabState
        title={NO_TICKETS_TITLE}
        body={NO_TICKETS_BODY}
        actions={<Button hug="start" variant="solid" label="Browse Scene" onPress={() => router.navigate("/")} />}
      />
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={back} />
      <FlatList
        testID="tickets-list"
        style={styles.fill}
        contentContainerStyle={[
          styles.content,
          { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right, paddingBottom: insets.bottom + space(4) },
        ]}
        data={rows}
        keyExtractor={rowKey}
        renderItem={({ item: row }) =>
          row.kind === "heading" ? (
            <View
              style={[styles.section, { marginTop: row.first ? space(3) : space(1) }]}
              accessible
              accessibilityRole="header"
              accessibilityLabel={`${row.section === "upcoming" ? "Upcoming" : "Past"}, ${row.count}`}
            >
              {/* F1's section labels ("This week", "Later"): mono, muted, 16 over the first row. */}
              <AppText variant="fMonoRegular" tone="muted">{`${row.section === "upcoming" ? "Upcoming" : "Past"} · ${row.count}`}</AppText>
            </View>
          ) : (
            <TicketRow item={row.item} imageUri={api?.assetUrl(row.item.imageUrl)} last={row.last} onPress={() => open(row.item)} />
          )
        }
        ListHeaderComponent={header}
        ListEmptyComponent={body}
        ListFooterComponent={
          ready && rows.length > 0 && ready.cachedAt === null ? (
            <FeedFooter loadingLabel="Loading more tickets" next={ready.nextCursor ? "auto" : "end"} loadingMore={ready.loadingMore} moreError={ready.moreError} onLoadMore={loadMore} />
          ) : undefined
        }
        onEndReached={() => {
          if (ready?.nextCursor && !ready.moreError) loadMore();
        }}
        onEndReachedThreshold={1}
        refreshControl={
          ready ? <RefreshControl refreshing={ready.refreshing} onRefresh={retry} tintColor={palette.foreground} colors={[palette.foreground]} /> : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  header: { paddingTop: space(3), rowGap: space(1) },
  section: { paddingTop: space(1), marginBottom: space(2) },
});

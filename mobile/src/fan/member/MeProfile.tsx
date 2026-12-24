import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { getMyBeenTo } from "~/api/social";
import { eventZone, formatDayTime, formatEventDateKey, type MemberSocialCounts, type MyTicketItem, type ProfileRecord, type PublicEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { EmptyState } from "~/ui/EmptyState";
import { StateMessage } from "~/ui/StateMessage";
import { useTabBarSpace } from "~/ui/TabBar";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { FeedFooter, RefreshNotice, RowPlaceholders } from "../FeedParts";
import { weekDates } from "../filters";
import { usePagedList } from "../usePagedList";
import { openOutside, useOpenLink } from "../open-link";
import { BeenToList, BeenToTicketList } from "../people/BeenTo";
import { MemberPhoto } from "../people/MemberPhoto";
import { InterestTags, ProfileCover, ProfileLinks, ProfileTabs, type ProfileStat } from "../people/ProfileParts";
import { CachedNotice } from "../tickets/CachedNotice";
import { deviceTicketsCache } from "../tickets/device";
import { REFRESH_AFTER_MS } from "../tickets/load";
import { TicketRow } from "../tickets/TicketRow";
import { cachedListNotice, LOAD_TICKETS_FAILED, NO_TICKETS_BODY, NO_TICKETS_TITLE } from "../tickets/ticket-words";
import type { TicketsCache } from "../tickets/tickets-cache";
import { chooseTicket } from "../tickets/tickets-store";
import { useMyTickets, type MyTicketsState } from "../tickets/useMyTickets";
import { beenToFromTickets, type BeenToTicket } from "./been-to-tickets";
import { ConfirmEmailState } from "./ConfirmEmailState";

type Tab = "tickets" | "been";

/** F1's two groups: what starts within the seven days from today (or is on now), and the rest. */
export function ticketGroups(items: readonly MyTicketItem[], now: Date): { label: string; items: MyTicketItem[] }[] {
  const upcoming = items.filter((item) => item.section === "upcoming");
  const thisWeek = (item: MyTicketItem) => {
    if (!item.eventListed || !item.eventStartsAt) return false;
    const zone = eventZone(item.eventTimeZone);
    const last = weekDates(formatEventDateKey(now.toISOString(), zone)).at(-1) ?? "";
    return formatEventDateKey(item.eventStartsAt, zone) <= last;
  };
  return [
    { label: "This week", items: upcoming.filter(thisWeek) },
    { label: "Later", items: upcoming.filter((item) => !thisWeek(item)) },
  ].filter((group) => group.items.length > 0);
}

/**
 * The signed-in account's own page (App v8 F1, G3, M1, M2): the cover, photo and numbers, the name, bio, links and
 * interests, then Tickets and Been to. Followers and Following open their lists (F4). Tickets are the saved copy at once, then read again, as the Tickets screen does.
 */
export function MeProfile({
  api,
  userId,
  email,
  profile,
  noProfile,
  counts,
  more,
  onSignedOut,
  onRefresh,
  cache = deviceTicketsCache(),
}: {
  api: ApiClient | null;
  userId: string;
  email: string | null;
  profile: ProfileRecord | null;
  /** It's been read and there isn't one: the page offers to make it. */
  noProfile: boolean;
  /** Null: not read, or the server doesn't have them yet. */
  counts: MemberSocialCounts | null;
  /** The ⋯ button. */
  more: ReactNode;
  onSignedOut: () => void;
  onRefresh: () => void;
  cache?: TicketsCache;
}) {
  const router = useRouter();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const tabBarSpace = useTabBarSpace();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [tab, setTab] = useState<Tab>("tickets");
  const { open, error: linkError } = useOpenLink(openOutside);
  const { state, reload, loadMore, lastReadAt } = useMyTickets(api, userId, cache, { enabled: true, onSignedOut });
  const focused = useIsFocused();
  useEffect(() => {
    const last = lastReadAt();
    if (focused && last !== null && Date.now() - last > REFRESH_AFTER_MS) reload();
  }, [focused, lastReadAt, reload]);

  const ready = state.status === "ready" ? state : null;
  const people = (which: "followers" | "following") => router.push({ pathname: "/people/followers", params: { tab: which } });
  const stats: ProfileStat[] = counts
    ? [
        { value: counts.beenToCount, label: "been to" },
        { value: counts.followerCount, label: counts.followerCount === 1 ? "follower" : "followers", onPress: () => people("followers") },
        { value: counts.followingCount, label: "following", onPress: () => people("following") },
      ]
    : [];
  const waiting = counts?.followRequestCount ?? 0;
  const openTicket = (item: MyTicketItem) => {
    chooseTicket(userId, item);
    router.push("/tickets/view");
  };
  return (
    <ScrollView
      testID="me-profile"
      style={{ backgroundColor: palette.background }}
      contentContainerStyle={{ paddingBottom: tabBarSpace }}
      refreshControl={
        <RefreshControl
          refreshing={ready?.refreshing ?? false}
          onRefresh={() => {
            reload();
            onRefresh();
          }}
          tintColor={palette.foreground}
          colors={[palette.foreground]}
        />
      }
    >
      <ProfileCover
        cover={profile}
        photo={
          profile ? (
            <MemberPhoto name={profile.displayName} path={profile.hasAvatar ? profile.avatarUrl : undefined} size={88} />
          ) : (
            <View style={styles.initial} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AppText variant="fH2">{(email ?? "S").slice(0, 1).toUpperCase()}</AppText>
            </View>
          )
        }
        stats={stats}
        more={more}
      />
      <View style={[styles.column, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        <View style={styles.bio}>
          <AppText variant={profile ? "fH2" : "fH3"} accessibilityRole="header" maxFontSizeMultiplier={1.6} selectable={!profile}>
            {profile?.displayName ?? email ?? "Your account"}
          </AppText>
          {profile?.bio ? <AppText variant="fBodyS">{profile.bio}</AppText> : null}
          <ProfileLinks instagramHandle={profile?.instagramHandle} spotifyUrl={profile?.spotifyUrl} links={profile?.links} onOpen={open} />
          <InterestTags interests={profile?.interests} />
          {linkError ? (
            <AppText variant="fBodyS" tone="danger">
              {linkError}
            </AppText>
          ) : null}
          {waiting > 0 ? (
            <TextLink label={waiting === 1 ? "1 person wants to follow you" : `${waiting.toLocaleString("en-AU")} people want to follow you`} hint="Opens your followers" onPress={() => people("followers")} />
          ) : null}
          {noProfile ? <TextLink label="Make your profile" hint="Opens Edit profile" onPress={() => router.push("/settings/profile")} /> : null}
        </View>
      </View>
      <ProfileTabs
        tabs={[
          { value: "tickets", label: "Tickets" },
          { value: "been", label: "Been to" },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      <View style={[styles.column, styles.list, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        {tab === "tickets" ? <Notice state={state} onRetry={reload} /> : null}
        {tab === "been" ? (
          api ? <BeenTo api={api} now={now} onExplore={() => router.navigate("/")} /> : null
        ) : state.status === "loading" ? (
          <RowPlaceholders label="Loading your tickets" />
        ) : state.status === "error" ? (
          state.failure.unverified ? (
            <ConfirmEmailState purpose="to see your tickets" />
          ) : (
            <StateMessage alert title={LOAD_TICKETS_FAILED} body={state.failure.message} action={{ label: "Try again", onPress: reload }} />
          )
        ) : (
          <Tickets items={state.items} total={state.counts.upcoming} now={now} api={api} onOpen={openTicket} onExplore={() => router.navigate("/")} />
        )}
        {ready && tab === "tickets" && ready.nextCursor !== null && ready.items.filter((item) => item.section === "upcoming").length < ready.counts.upcoming ? (
          <FeedFooter loadingLabel="Loading more tickets" next="button" loadingMore={ready.loadingMore} moreError={ready.moreError} onLoadMore={loadMore} />
        ) : null}
        {/* Tickets from before (also refunded, sent on or never scanned) keep their own list. */}
        {tab === "been" && ready && ready.counts.past > 0 ? <TextLink label="Past tickets" hint="Opens all your tickets" onPress={() => router.push("/tickets")} /> : null}
      </View>
    </ScrollView>
  );
}

function Notice({ state, onRetry }: { state: MyTicketsState; onRetry: () => void }) {
  if (state.status !== "ready" || !state.refreshError) return null;
  if (state.cachedAt === null) return <RefreshNotice onRetry={onRetry} />;
  return <CachedNotice text={cachedListNotice(formatDayTime(new Date(state.cachedAt).toISOString()), true)} onRetry={onRetry} />;
}

function Tickets({
  items,
  total,
  now,
  api,
  onOpen,
  onExplore,
}: {
  items: readonly MyTicketItem[];
  total: number;
  now: Date;
  api: ApiClient | null;
  onOpen: (item: MyTicketItem) => void;
  onExplore: () => void;
}) {
  const groups = ticketGroups(items, now);
  if (groups.length === 0 && total === 0) {
    return <EmptyState title={NO_TICKETS_TITLE} body={NO_TICKETS_BODY} actions={<Button hug size="m" variant="signal" label="Explore events" onPress={onExplore} />} />;
  }
  return (
    <>
      {groups.map((group) => (
        <View key={group.label} style={styles.group}>
          <AppText variant="fLabel" tone="muted" accessibilityRole="header">
            {group.label}
          </AppText>
          {group.items.map((item, at) => (
            // Never keyed by the order or transfer id: ids are credentials, kept out of the view tree.
            <TicketRow key={at} item={item} imageUri={api?.assetUrl(item.imageUrl)} last onPress={() => onOpen(item)} />
          ))}
        </View>
      ))}
    </>
  );
}

/** G3: the past events a ticket of the account's was scanned into. A tile opens the event. */
function BeenTo({ api, now, onExplore }: { api: ApiClient; now: Date; onExplore: () => void }) {
  const load = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      const page = await getMyBeenTo(api, cursor, signal);
      return { ...page, items: page.items.map((item) => item.event) };
    },
    [api],
  );
  const list = usePagedList(load, eventKey);
  const empty = (
    <EmptyState
      title="Nothing here yet"
      body="Events show up here after your ticket is scanned at the door."
      actions={<Button hug size="m" variant="signal" label="Explore events" onPress={onExplore} />}
    />
  );
  // A server without the list yet: the same events, worked out from the account's own tickets.
  if (list.state.status === "error" && list.state.missing) return <BeenToTickets api={api} empty={empty} />;
  return <BeenToList api={api} list={list} now={now} empty={empty} />;
}

function BeenToTickets({ api, empty }: { api: ApiClient; empty: ReactNode }) {
  const load = useCallback((cursor: string | null, signal: AbortSignal) => beenToFromTickets(api, cursor, signal), [api]);
  return <BeenToTicketList api={api} list={usePagedList(load, ticketEvent)} empty={empty} />;
}

const ticketEvent = (item: BeenToTicket) => item.eventSlug;

const eventKey = (event: PublicEvent) => event.eventId;

const styles = StyleSheet.create({
  column: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  initial: { width: 88, height: 88, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: figma.raised },
  // F1: 16 under the cover, 8 between the lines and before the tabs.
  bio: { paddingTop: space(2), paddingBottom: space(1), rowGap: space(1) },
  list: { paddingTop: space(1), rowGap: space(2) },
  group: { rowGap: space(2) },
});

import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { assignPoster, eventZone, formatDayTime, formatEventDateKey, formatEventDateShort, type MyTicketItem, type ProfileRecord } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { EmptyState } from "~/ui/EmptyState";
import { StateMessage } from "~/ui/StateMessage";
import { useTabBarSpace } from "~/ui/TabBar";
import { TextLink } from "~/ui/TextLink";
import { useNow } from "~/ui/useNow";
import { TileCard } from "../EventTile";
import { FeedFooter, RefreshNotice, RowPlaceholders } from "../FeedParts";
import { weekDates } from "../filters";
import { useOpenLink } from "../open-link";
import { MemberPhoto } from "../people/MemberPhoto";
import { ProfileCover, ProfileLink, ProfileTabs, type ProfileStat } from "../people/ProfileParts";
import { CachedNotice } from "../tickets/CachedNotice";
import { deviceTicketsCache } from "../tickets/device";
import { REFRESH_AFTER_MS } from "../tickets/load";
import { TicketRow } from "../tickets/TicketRow";
import { cachedListNotice, LOAD_TICKETS_FAILED, NO_TICKETS_BODY, NO_TICKETS_TITLE, NOT_LISTED_WHEN, ROW_HINT, rowLabel } from "../tickets/ticket-words";
import type { TicketsCache } from "../tickets/tickets-cache";
import { chooseTicket } from "../tickets/tickets-store";
import { useMyTickets, type MyTicketsState } from "../tickets/useMyTickets";
import { ConfirmEmailState } from "./ConfirmEmailState";

type Tab = "tickets" | "been";

/** A night the account held a ticket to that's over: not one refunded, sent on, or voided. */
export function wasBeenTo(item: MyTicketItem): boolean {
  if (item.section !== "past") return false;
  return item.kind === "order" ? item.status === "paid" && item.heldCount > 0 : item.status === "valid";
}

/** One entry per event (two orders for a night are one night), as the list has them. */
export function beenToEvents(items: readonly MyTicketItem[]): MyTicketItem[] {
  const seen = new Set<string>();
  return items.filter(wasBeenTo).filter((item) => {
    const key = item.eventSlug ?? `${item.eventTitle}|${item.eventStartsAt ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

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
 * The signed-in account's own page (App v8 F1, G3, M1, M2): the cover with its photo and numbers, the name, bio and links, then
 * Tickets and Been to. What the API doesn't have isn't drawn: a banner photo, followers and interests. "Been to" counts only
 * once every past ticket is read. Tickets are the saved copy at once, then read again, as the Tickets screen does.
 */
export function MeProfile({
  api,
  userId,
  email,
  profile,
  noProfile,
  following,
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
  following: number | null;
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
  const { open, error: linkError } = useOpenLink();
  const { state, reload, loadMore, lastReadAt } = useMyTickets(api, userId, cache, { enabled: true, onSignedOut });
  const focused = useIsFocused();
  useEffect(() => {
    const last = lastReadAt();
    if (focused && last !== null && Date.now() - last > REFRESH_AFTER_MS) reload();
  }, [focused, lastReadAt, reload]);

  const ready = state.status === "ready" ? state : null;
  const been = useMemo(() => (ready ? beenToEvents(ready.items) : []), [ready]);
  const whole = ready !== null && ready.nextCursor === null && ready.cachedAt === null;
  const stats: ProfileStat[] = [
    ...(whole ? [{ value: been.length, label: "been to" }] : []),
    ...(following === null ? [] : [{ value: following, label: "following" }]),
  ];
  const openTicket = (item: MyTicketItem) => {
    chooseTicket(userId, item);
    router.push("/tickets/view");
  };
  const handle = profile?.instagramHandle;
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
          {handle ? (
            <View style={styles.links}>
              <ProfileLink label="Instagram" name={`@${handle} on Instagram`} onPress={() => open(`https://www.instagram.com/${encodeURIComponent(handle)}/`)} />
            </View>
          ) : null}
          {linkError ? (
            <AppText variant="fBodyS" tone="danger">
              {linkError}
            </AppText>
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
        <Notice state={state} onRetry={reload} />
        {state.status === "loading" ? (
          <RowPlaceholders label="Loading your tickets" />
        ) : state.status === "error" ? (
          state.failure.unverified ? (
            <ConfirmEmailState purpose="to see your tickets" />
          ) : (
            <StateMessage alert title={LOAD_TICKETS_FAILED} body={state.failure.message} action={{ label: "Try again", onPress: reload }} />
          )
        ) : tab === "tickets" ? (
          <Tickets items={state.items} total={state.counts.upcoming} now={now} api={api} onOpen={openTicket} onExplore={() => router.navigate("/")} />
        ) : (
          <BeenTo items={been} api={api} onOpen={openTicket} />
        )}
        {ready && ready.nextCursor !== null && (tab === "been" || ready.items.filter((item) => item.section === "upcoming").length < ready.counts.upcoming) ? (
          <FeedFooter loadingLabel="Loading more tickets" next="button" loadingMore={ready.loadingMore} moreError={ready.moreError} onLoadMore={loadMore} />
        ) : null}
        {/* Refunded, sent and void tickets were never a night out: they stay on the full list. */}
        {tab === "been" && ready?.items.some((item) => item.section === "past" && !wasBeenTo(item)) ? (
          <TextLink label="Refunded and sent tickets" hint="Opens all your tickets" onPress={() => router.push("/tickets")} />
        ) : null}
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
          <AppText variant="fBodyS" tone="muted" accessibilityRole="header" style={styles.groupName}>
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

function BeenTo({ items, api, onOpen }: { items: readonly MyTicketItem[]; api: ApiClient | null; onOpen: (item: MyTicketItem) => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  if (items.length === 0) return <EmptyState title="Nothing here yet" body="Nights you’ve had a ticket to show up here once they’re over." />;
  const tileWidth = (Math.min(width - insets.left - insets.right, 560 + space(4)) - space(4) - space(2)) / 2;
  return (
    <View style={styles.grid}>
      {items.map((item, at) => (
        <View key={at} style={{ width: tileWidth }}>
          <TileCard
            event={{ poster: assignPoster(item.eventSlug ?? item.eventTitle), imageFocus: item.imageFocus }}
            imageUri={item.eventListed ? api?.assetUrl(item.imageUrl) : undefined}
            dimmed={false}
            title={item.eventTitle}
            meta={beenToMeta(item)}
            label={rowLabel(item)}
            hint={ROW_HINT}
            onPress={() => onOpen(item)}
          />
        </View>
      ))}
    </View>
  );
}

/** A Been to tile's line, as an event tile's: "Sat 14 Nov · Coburg", or "No longer listed". */
function beenToMeta(item: MyTicketItem): string {
  if (!item.eventListed || !item.eventStartsAt) return NOT_LISTED_WHEN;
  return [formatEventDateShort(item.eventStartsAt, eventZone(item.eventTimeZone)), item.suburb].filter(Boolean).join(" · ");
}

const styles = StyleSheet.create({
  column: { width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  initial: { width: 88, height: 88, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: figma.raised },
  // F1: 16 under the cover, 8 between the lines and before the tabs.
  bio: { paddingTop: space(2), paddingBottom: space(1), rowGap: space(1) },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2) },
  list: { paddingTop: space(1), rowGap: space(2) },
  group: { rowGap: space(2) },
  groupName: { lineHeight: 16 },
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});

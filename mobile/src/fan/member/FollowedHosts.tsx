import { useRouter } from "expo-router";
import { useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ApiClient } from "~/api/client";
import { getFollowedHosts } from "~/api/profile";
import type { FollowedOrganiser } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { EmptyState } from "~/ui/EmptyState";
import { FeedFooter, RowPlaceholders } from "../FeedParts";
import { FollowButton } from "../FollowButton";
import { HostLogo } from "../HostLogo";
import { usePagedList } from "../usePagedList";
import { TabState } from "./TabState";

const keyOf = (host: FollowedOrganiser) => host.organiserId;

/**
 * Saved's Hosts (App v8 S1): the hosts the account follows, most recent first, each with its Follow button; tapping
 * one opens its page. Unfollowing keeps the row until the list is next read, so a mis-tap is undone by tapping again.
 * The API sends no logo here, so hosts show their initials.
 */
export function FollowedHosts({ api, onBrowse }: { api: ApiClient; onBrowse: () => void }) {
  const load = useCallback((cursor: string | null, signal: AbortSignal) => getFollowedHosts(api, cursor, signal), [api]);
  const { state, reload, loadMore } = usePagedList(load, keyOf);
  if (state.status === "loading") return <RowPlaceholders label="Loading the hosts you follow" />;
  if (state.status === "error") {
    return (
      <TabState
        alert
        title="Couldn’t load the hosts you follow"
        body={state.message}
        actions={<Button hug size="m" variant="outline" label="Try again" onPress={reload} />}
      />
    );
  }
  if (state.items.length === 0) {
    return (
      <EmptyState
        dots
        title="No hosts saved"
        body="Follow a host from their page to see their next events here."
        actions={<Button hug size="m" variant="signal" label="Explore events" onPress={onBrowse} />}
      />
    );
  }
  return (
    <View>
      {state.items.map((host) => (
        <HostRow key={host.organiserId} host={host} />
      ))}
      {state.nextCursor ? (
        <FeedFooter next="button" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} loadingLabel="Loading more hosts" />
      ) : null}
    </View>
  );
}

function HostRow({ host }: { host: FollowedOrganiser }) {
  const router = useRouter();
  const palette = usePalette();
  return (
    <View style={[styles.row, { borderBottomColor: palette.surfaceBorder }]}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={host.displayName}
        accessibilityHint="Opens the host’s page"
        onPress={() => router.push({ pathname: "/organisers/[organiserId]", params: { organiserId: host.organiserId } })}
        style={({ pressed }) => [styles.host, pressed && styles.pressed]}
      >
        <HostLogo name={host.displayName} uri={undefined} size={40} />
        <AppText variant="fBodySStrong" style={styles.name}>
          {host.displayName}
        </AppText>
      </Pressable>
      <FollowButton variant="small" organiserId={host.organiserId} hostName={host.displayName} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", columnGap: space(2), paddingVertical: space(1.5), borderBottomWidth: 1 },
  host: { flex: 1, minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  name: { flex: 1 },
  pressed: { opacity: 0.6 },
});

import { useRouter } from "expo-router";
import { useMemo } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { EventTile } from "~/fan/EventTile";
import { FeedFooter, RowPlaceholders } from "~/fan/FeedParts";
import type { PagedList } from "~/fan/usePagedList";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { space } from "~/theme/tokens";
import { StateMessage } from "~/ui/StateMessage";

/** App v8's two columns of event tiles, 16 apart (G3, U1). */
export function EventGrid({ api, events, now }: { api: ApiClient; events: readonly PublicEvent[]; now: Date }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const adapted = useMemo(() => events.map(adaptPublicEvent), [events]);
  const tileWidth = (Math.min(width - insets.left - insets.right, 560 + space(4)) - space(4) - space(2)) / 2;
  return (
    <View style={styles.grid}>
      {adapted.map((event) => (
        <View key={event.id} style={{ width: tileWidth }}>
          <EventTile
            event={event}
            imageUri={api.assetUrl(event.imageUrl)}
            logoUri={api.assetUrl(event.organiserLogoThumbUrl)}
            now={now}
            onPress={() => router.push({ pathname: "/events/[slug]", params: { slug: event.slug } })}
          />
        </View>
      ))}
    </View>
  );
}

/** A Been to list (Me's, or another member's), a page at a time. `empty`: what an empty one says. */
export function BeenToList({ api, list, now, empty }: { api: ApiClient; list: PagedList<PublicEvent>; now: Date; empty: React.ReactNode }) {
  const { state, reload, loadMore } = list;
  if (state.status === "loading") return <RowPlaceholders label="Loading the events" />;
  if (state.status === "error") return <StateMessage alert title="Couldn’t load Been to" body={state.message} action={{ label: "Try again", onPress: reload }} />;
  if (state.items.length === 0 && !state.nextCursor) return empty;
  return (
    <>
      <EventGrid api={api} events={state.items} now={now} />
      {state.nextCursor ? <FeedFooter next="button" loadingLabel="Loading more events" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});

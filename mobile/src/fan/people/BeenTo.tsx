import { useRouter } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { ApiClient } from "~/api/client";
import { TileCard } from "~/fan/EventTile";
import { FeedFooter, RowPlaceholders } from "~/fan/FeedParts";
import type { BeenToTicket } from "~/fan/member/been-to-tickets";
import { TileGrid, useTileWidth } from "~/fan/TileGrid";
import type { PagedList } from "~/fan/usePagedList";
import { adaptPublicEvent, assignPoster, eventZone, formatEventDateShort, type PublicEvent } from "~/shared";
import { space } from "~/theme/tokens";
import { StateMessage } from "~/ui/StateMessage";

/** An API list's events as the grid of tiles (G3, U1). */
export function EventGrid({ api, events, now }: { api: ApiClient; events: readonly PublicEvent[]; now: Date }) {
  const router = useRouter();
  const adapted = useMemo(() => events.map(adaptPublicEvent), [events]);
  return <TileGrid assetUrl={api.assetUrl} events={adapted} now={now} onEvent={(event) => router.push({ pathname: "/events/[slug]", params: { slug: event.slug } })} />;
}

/** A Been to list (Me's, or another member's), a page at a time. `empty`: what an empty one says. */
export function BeenToList({ api, list, now, empty }: { api: ApiClient; list: PagedList<PublicEvent>; now: Date; empty: ReactNode }) {
  return (
    <Paged list={list} empty={empty}>
      {(events) => <EventGrid api={api} events={events} now={now} />}
    </Paged>
  );
}

/** Me's Been to worked out from the account's tickets (been-to-tickets.ts): G3's tiles, with what a ticket knows of its event. */
export function BeenToTicketList({ api, list, empty }: { api: ApiClient; list: PagedList<BeenToTicket>; empty: ReactNode }) {
  const router = useRouter();
  const width = useTileWidth();
  return (
    <Paged list={list} empty={empty}>
      {(items) => (
        <View style={styles.grid}>
          {items.map((item) => {
            const meta = [formatEventDateShort(item.eventStartsAt, eventZone(item.eventTimeZone)), item.suburb?.trim()].filter(Boolean).join(" · ");
            return (
              <View key={item.eventSlug} style={{ width }}>
                <TileCard
                  event={{ poster: assignPoster(item.eventSlug), imageFocus: item.imageFocus }}
                  imageUri={api.assetUrl(item.imageUrl)}
                  dimmed
                  title={item.eventTitle}
                  meta={meta}
                  label={`${item.eventTitle}, ${meta}`}
                  onPress={() => router.push({ pathname: "/events/[slug]", params: { slug: item.eventSlug } })}
                />
              </View>
            );
          })}
        </View>
      )}
    </Paged>
  );
}

function Paged<T>({ list, empty, children }: { list: PagedList<T>; empty: ReactNode; children: (items: readonly T[]) => ReactNode }) {
  const { state, reload, loadMore } = list;
  if (state.status === "loading") return <RowPlaceholders label="Loading the events" />;
  if (state.status === "error") return <StateMessage alert title="Couldn’t load Been to" body={state.message} action={{ label: "Try again", onPress: reload }} />;
  if (state.items.length === 0 && !state.nextCursor) return empty;
  return (
    <>
      {children(state.items)}
      {state.nextCursor ? <FeedFooter next="button" loadingLabel="Loading more events" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});

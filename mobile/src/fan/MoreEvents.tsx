import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { categoryLabel, moreFromOrganiser, type SheltuhEvent } from "~/shared";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { EventRow } from "./EventRow";
import { useLargeText } from "./large-text";
import type { SimilarState } from "./more-events";
import { TileGrid } from "./TileGrid";
import type { HostState } from "./useOrganiserProfile";

export const ROW_FAILED = "Couldn’t load these events.";

interface Props {
  event: SheltuhEvent;
  now: Date;
  assetUrl: (path: string | undefined) => string | undefined;
  /** The host's public profile, whose upcoming events are "More from". */
  host: HostState;
  onRetryHost: () => void;
  similar: SimilarState;
  onRetrySimilar: () => void;
  onEvent: (event: SheltuhEvent) => void;
  /** "See all": the host's page, and the category's events in Search. */
  onSeeHost: () => void;
  onSeeCategory: () => void;
}

/**
 * Where to go next, under the event (the web's MoreFromOrganiser and SimilarNearby): the host's other upcoming events,
 * then ones like it nearby, at most four each. Nothing while they load or when there are none; one that can't be read says so.
 */
export function MoreEvents({ event, now, assetUrl, host, onRetryHost, similar, onRetrySimilar, onEvent, onSeeHost, onSeeCategory }: Props) {
  const name = event.organiserName.trim();
  const category = categoryLabel(event);
  const suburb = event.suburb.trim();
  return (
    <>
      <Row
        title={`More from ${name}`}
        events={host.status === "ready" ? moreFromOrganiser(event, host.profile.upcomingEvents, now) : []}
        status={host.status}
        onRetry={onRetryHost}
        seeAllLabel={`See all events by ${name}`}
        onSeeAll={onSeeHost}
        now={now}
        assetUrl={assetUrl}
        onEvent={onEvent}
      />
      <Row
        title="Similar nearby"
        note={suburb ? `${category} · near ${suburb}` : category}
        events={similar.status === "ready" ? similar.events : []}
        status={similar.status}
        onRetry={onRetrySimilar}
        seeAllLabel={`See all ${category} events`}
        onSeeAll={onSeeCategory}
        now={now}
        assetUrl={assetUrl}
        onEvent={onEvent}
      />
    </>
  );
}

function Row({
  title,
  note,
  events,
  status,
  onRetry,
  seeAllLabel,
  onSeeAll,
  now,
  assetUrl,
  onEvent,
}: {
  title: string;
  note?: string;
  events: readonly SheltuhEvent[];
  status: HostState["status"];
  onRetry: () => void;
  seeAllLabel: string;
  onSeeAll: () => void;
} & Pick<Props, "now" | "assetUrl" | "onEvent">) {
  const large = useLargeText();
  // Trying again keeps the notice, its button busy, until the read settles, so VoiceOver's focus stays on it.
  const [hadFailed, setHadFailed] = useState(false);
  const failed = status === "error" || (status === "loading" && hadFailed);
  if (hadFailed !== failed) setHadFailed(failed);
  let body: ReactNode;
  if (failed) {
    body = (
      <View style={styles.failed}>
        <AppText variant="fBodyS" tone="muted">
          {ROW_FAILED}
        </AppText>
        <Button
          hug="start"
          size="m"
          variant="outline"
          label="Try again"
          accessibilityLabel={`Try again, ${title}`}
          busy={status === "loading"}
          busyLabel="Trying again…"
          onPress={onRetry}
        />
      </View>
    );
  } else if (events.length > 0) {
    // A tile's one-line title and date are cut short at large text: the list row, which wraps, instead.
    body = large ? (
      <View>
        {events.map((other, index) => (
          <EventRow key={other.id} event={other} imageUri={assetUrl(other.imageUrl)} now={now} withGoing onPress={() => onEvent(other)} last={index === events.length - 1} />
        ))}
      </View>
    ) : (
      <TileGrid assetUrl={assetUrl} events={events} now={now} onEvent={onEvent} />
    );
  } else return null;
  return (
    <View testID="more-events" style={styles.section}>
      <View style={[styles.head, large && styles.headStacked]}>
        <View style={large ? undefined : styles.titles}>
          <AppText variant="fTitleM" accessibilityRole="header">
            {title}
          </AppText>
          {note ? (
            <AppText variant="fMono" tone="muted">
              {note}
            </AppText>
          ) : null}
        </View>
        {failed ? null : (
          <Pressable accessibilityRole="link" accessibilityLabel={seeAllLabel} onPress={onSeeAll} style={({ pressed }) => [styles.seeAll, pressed && styles.pressed]}>
            <AppText variant="fBodySStrong">See all →</AppText>
          </Pressable>
        )}
      </View>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  // 32 between the page's end and each row.
  section: { marginTop: space(4), rowGap: space(1.5) },
  head: { flexDirection: "row", alignItems: "flex-start", columnGap: space(2) },
  headStacked: { flexDirection: "column" },
  titles: { flex: 1, rowGap: space(0.5) },
  // On the title's line, 48 to touch.
  seeAll: { minHeight: TARGET_MIN, justifyContent: "center", marginVertical: -9.5 },
  failed: { rowGap: space(1.5) },
  pressed: { opacity: 0.6 },
});

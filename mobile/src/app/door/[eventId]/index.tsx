import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { getCheckInSummary } from "~/api/check-ins";
import { ApiError } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { isUuid } from "~/api/ids";
import { doorProblemOf, type DoorProblem } from "~/door/check-in-errors";
import { SessionCheck } from "~/door/SessionCheck";
import { eventZone, formatEventDateTimeRange, zoneSuffix, type CheckInSummary } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

type Load = { status: "loading" } | { status: "ready"; summary: CheckInSummary; refreshing: boolean } | { status: "error"; problem: DoorProblem };

const count = (n: number) => n.toLocaleString("en-AU");

/**
 * An event's door (A1: the title and the counters from GET …/check-ins; the scanner comes in A2). The API
 * decides who may see it: 403, 404 and 409 (tickets sold elsewhere) are explained.
 */
export default function EventDoorScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const router = useRouter();
  const api = useApiClient();
  const palette = usePalette();
  // An id that isn't a uuid never reaches the API: it's "Event not found" straight away.
  const [load, setLoad] = useState<Load>(() =>
    isUuid(eventId) ? { status: "loading" } : { status: "error", problem: doorProblemOf(new ApiError(404, "Event not found.")) },
  );
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => {
    setLoad((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    setAttempt((n) => n + 1);
  }, []);
  const back = () => (router.canGoBack() ? router.back() : router.replace("/door"));

  useEffect(() => {
    if (!api || !isUuid(eventId)) return;
    const controller = new AbortController();
    getCheckInSummary(api, eventId, controller.signal).then(
      (summary) => {
        if (!controller.signal.aborted) setLoad({ status: "ready", summary, refreshing: false });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoad({ status: "error", problem: doorProblemOf(error) });
      },
    );
    return () => controller.abort();
  }, [api, eventId, attempt]);

  const title = load.status === "ready" ? load.summary.event.title : "Door check-in";
  return (
    <>
      <AppHeader title={title} back={{ label: "Your events", onPress: back }} />
      <Screen
        refreshControl={
          load.status === "ready" ? <RefreshControl refreshing={load.refreshing} onRefresh={reload} tintColor={palette.foreground} /> : undefined
        }
      >
        {load.status === "loading" ? (
          <AppText tone="muted">Loading check-in…</AppText>
        ) : load.status === "error" && load.problem.action === "recheck" ? (
          <SessionCheck onValid={reload} />
        ) : load.status === "error" ? (
          <StateMessage
            alert
            title={load.problem.title}
            body={load.problem.body}
            action={
              load.problem.action === "retry"
                ? { label: "Try again", onPress: reload }
                : { label: "Back to your events", onPress: back }
            }
          />
        ) : (
          <Counters summary={load.summary} />
        )}
      </Screen>
    </>
  );
}

function Counters({ summary }: { summary: CheckInSummary }) {
  const { event, checkedIn, ticketsSold, capacity } = summary;
  const zone = eventZone(event.timeZone);
  const toCome = Math.max(0, ticketsSold - checkedIn);
  return (
    <View style={styles.counters}>
      <AppText variant="title" accessibilityRole="header">
        {event.title}
      </AppText>
      <AppText tone="muted">{`${formatEventDateTimeRange(event.startsAt, event.endsAt, zone)}${zoneSuffix(zone, event.state, event.startsAt)}`}</AppText>
      <View accessible accessibilityLabel={`${count(checkedIn)} of ${count(ticketsSold)} checked in. ${count(toCome)} to come. Capacity ${count(capacity)}.`}>
        <AppText variant="numeral">{count(checkedIn)}</AppText>
        <AppText>{`of ${count(ticketsSold)} checked in`}</AppText>
        <AppText tone="muted">{ticketsSold > 0 ? `${count(toCome)} to come · capacity ${count(capacity)}` : `Capacity ${count(capacity)}`}</AppText>
      </View>
      {ticketsSold === 0 ? <AppText tone="muted">No tickets have been sold for this event yet.</AppText> : null}
      <AppText tone="muted">Scanning tickets comes in the next test build. Pull down to refresh the count.</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  counters: { rowGap: space(1.5) },
});

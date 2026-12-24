import { useLocalSearchParams, useRouter } from "expo-router";
import { useApiClient } from "~/api/useApiClient";
import { useSavedEventZone } from "~/door/cached-door-events";
import { NeedsReview } from "~/door/NeedsReview";
import { useOfflineDoor } from "~/door/offline/OfflineDoorProvider";
import { useEventLog } from "~/door/offline/useEventLog";
import { useCheckInSummary } from "~/door/useCheckInSummary";
import { eventZone } from "~/shared";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/**
 * Needs review (the native app plan §2.1.4): the let-ins this phone made offline for the event that Sheltüh didn't
 * confirm at sync. It's read from the phone, so it works offline; the event's zone comes from Sheltüh when it can,
 * otherwise from the event list saved on the phone.
 */
export default function NeedsReviewScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const router = useRouter();
  const api = useApiClient();
  const summary = useCheckInSummary(api, eventId);
  const { log, error: logError } = useEventLog(eventId);
  const offline = useOfflineDoor();
  const error = logError ?? (offline?.snapshot.status === "error" ? offline.snapshot.error : null);
  const savedZone = useSavedEventZone(eventId);
  // Sheltüh's copy of the event first; without it (offline), the zone saved with the picker's list.
  const zone = eventZone(summary.summary?.event.timeZone ?? savedZone);
  const back = () => (router.canGoBack() ? router.back() : router.replace({ pathname: "/door/[eventId]", params: { eventId } }));
  return (
    <>
      <AppHeader title="Needs review" back={{ label: "Door", onPress: back }} />
      <Screen>
        <AppText>
          These people were let in offline on this phone, and Sheltüh didn’t confirm their tickets when it synced. A copied
          ticket let in on two phones shows here. Check with the ticket holder, then mark each one reviewed.
        </AppText>
        {error ? (
          <StateMessage alert title="Couldn’t open this phone’s offline door" body={error} />
        ) : !log ? (
          <AppText tone="muted" accessibilityLiveRegion="polite">
            Loading…
          </AppText>
        ) : (
          <NeedsReview entries={log.needsReview()} timeZone={zone} onReviewed={(id) => log.markReviewed(id)} />
        )}
      </Screen>
    </>
  );
}

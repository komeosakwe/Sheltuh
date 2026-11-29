import { useKeepAwake } from "expo-keep-awake";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { AccessibilityInfo, RefreshControl, StyleSheet, View } from "react-native";
import { undoCheckIn } from "~/api/check-ins";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { CameraScanner } from "~/door/CameraScanner";
import { doorProblemOf } from "~/door/check-in-errors";
import { Counters } from "~/door/Counters";
import { DoorSettings } from "~/door/DoorSettings";
import { ManualEntry } from "~/door/ManualEntry";
import { useOfflineDoor } from "~/door/offline/OfflineDoorProvider";
import { useEventLog } from "~/door/offline/useEventLog";
import { OfflineBanner, SyncStatus } from "~/door/OfflineStatus";
import { RecentScans } from "~/door/RecentScans";
import { ResultPanel } from "~/door/ResultPanel";
import { undoErrorOutcome, type UndoOutcome } from "~/door/undo-reason";
import { UndoSheet } from "~/door/UndoSheet";
import { useCheckInSummary } from "~/door/useCheckInSummary";
import { useDoorScanner } from "~/door/useDoorScanner";
import { useOnline } from "~/door/useOnline";
import { eventZone, formatEventDateTimeRange, zoneSuffix, type CheckInResult, type UndoTarget } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/**
 * An event's door (docs/design/check-in.md; the native app plan §2.1): the counters, the camera scanner and its
 * result panel, typing a code, the Offline door, recent scans and undo. The screen stays awake while it's open.
 */
export default function EventDoorScreen() {
  useKeepAwake();
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const router = useRouter();
  const auth = useAuth();
  const api = useApiClient();
  const palette = usePalette();
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  const offlineSnapshot = offline?.snapshot;
  const { log, error: logError } = useEventLog(eventId);

  const summary = useCheckInSummary(api, eventId);
  const zone = eventZone(summary.summary?.event.timeZone);
  const { adjustCheckedIn, scheduleRefresh, load: reloadSummary } = summary;
  const online = useOnline(
    useCallback(() => {
      AccessibilityInfo.announceForAccessibility("Back online.");
      void reloadSummary();
    }, [reloadSummary]),
  );

  const onServerResult = useCallback(
    (result: CheckInResult) => {
      if (result.outcome === "admitted") adjustCheckedIn(1);
      scheduleRefresh();
    },
    [adjustCheckedIn, scheduleRefresh],
  );
  const { machine, snapshot } = useDoorScanner({
    api,
    eventId,
    door,
    log,
    vibrate: offlineSnapshot?.vibrate ?? true,
    timeZone: zone,
    onServerResult,
  });

  const [undoTarget, setUndoTarget] = useState<UndoTarget | null>(null);
  const [undoFromPanel, setUndoFromPanel] = useState<number | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/door"));
  // The session ended by itself: sign in again. This phone's offline let-ins stay for the same account.
  const signInAgain = () => void auth.signOut();

  function openUndo(target: UndoTarget, fromPanel: number | null) {
    setUndoFromPanel(fromPanel);
    // The refusal it came from doesn't time out behind the sheet.
    if (fromPanel !== null) machine?.setPaused(true);
    setUndoTarget(target);
  }

  function closeUndo() {
    if (undoFromPanel !== null) machine?.setPaused(false);
    setUndoFromPanel(null);
    setUndoTarget(null);
  }

  async function submitUndo(target: UndoTarget, reason: string): Promise<UndoOutcome> {
    if (!api) return { ok: false, notice: "This build has no Sheltüh address to undo with." };
    try {
      const result = await undoCheckIn(api, eventId, target.checkInId, { reason });
      if (result.outcome === "superseded") {
        return { ok: false, notice: "This ticket was checked in again since. Close this and undo the newer check-in instead." };
      }
      if (result.outcome === "undone") {
        adjustCheckedIn(-1);
        AccessibilityInfo.announceForAccessibility(`Check-in undone. ${result.ticket.ticketTypeName}, code ends ${result.ticket.codeLast4}.`);
        // Scanning the ticket again should go to Sheltüh, even offline: this phone forgets it admitted it. (If the
        // phone can't save that, the guard keeps refusing the code offline only: the safe side.)
        void log?.forgetAdmission(target.checkInId).catch(() => undefined);
      } else {
        AccessibilityInfo.announceForAccessibility("That check-in was already undone.");
      }
      const fromPanel = undoFromPanel;
      closeUndo();
      // Undone from an Already-checked-in panel: that refusal no longer holds, so the panel goes.
      if (fromPanel !== null) machine?.dismiss(fromPanel);
      scheduleRefresh();
      return { ok: true };
    } catch (error) {
      return undoErrorOutcome(error);
    }
  }

  const firstError = summary.summary === null ? summary.firstError : null;
  if (firstError) {
    const problem = doorProblemOf(firstError);
    return (
      <>
        <AppHeader title="Door check-in" back={{ label: "Your events", onPress: back }} />
        <Screen>
          <StateMessage
            alert
            title={problem.title}
            body={problem.body}
            action={
              problem.action === "retry"
                ? { label: "Try again", onPress: summary.retryFirstLoad }
                : problem.action === "sign-in"
                  ? { label: "Sign in", onPress: signInAgain }
                  : { label: "Back to your events", onPress: back }
            }
          />
        </Screen>
      </>
    );
  }

  const display = snapshot.display;
  const overlay =
    display.kind === "result" && machine ? (
      <ResultPanel
        key={display.id}
        result={display.result}
        busy={display.retrying || (snapshot.inFlight && display.result.kind === "offline")}
        timeZone={zone}
        onRetry={() => machine.retry()}
        onDismiss={() => machine.dismiss()}
        onSignIn={signInAgain}
        onBack={back}
        onLetInOffline={() => void machine.letInOffline()}
        onUndo={(target) => openUndo(target, display.id)}
        onPauseChange={(paused) => {
          if (undoFromPanel === null) machine.setPaused(paused);
        }}
      />
    ) : display.kind === "checking" && display.showText ? (
      <View style={[styles.checking, { backgroundColor: palette.background }]}>
        <AppText variant="heading" accessibilityLiveRegion="polite">
          Checking…
        </AppText>
        <AppText tone="muted">{`Code ends ${display.code.slice(-4)}`}</AppText>
      </View>
    ) : null;

  const data = summary.summary;
  return (
    <>
      <AppHeader title={data ? data.event.title || "Untitled event" : "Door check-in"} back={{ label: "Your events", onPress: back }} />
      <OfflineBanner online={online} offlineDoor={offlineSnapshot?.enabled === true} />
      <Screen
        refreshControl={
          data ? <RefreshControl refreshing={summary.refreshing} onRefresh={() => void summary.refreshNow()} tintColor={palette.foreground} /> : undefined
        }
      >
        {data ? (
          <>
            <AppText tone="muted">{`${formatEventDateTimeRange(data.event.startsAt, data.event.endsAt, zone)}${zoneSuffix(zone, data.event.state, data.event.startsAt)}`}</AppText>
            <Counters summary={data} updatedAt={summary.updatedAt} refreshFailed={summary.refreshFailed} unsynced={log?.pending() ?? 0} />
          </>
        ) : (
          <AppText tone="muted" accessibilityLiveRegion="polite">
            Loading check-in…
          </AppText>
        )}
        <CameraScanner accepting={machine?.acceptingDecodes ?? false} onDecoded={(raw) => machine?.submitDecoded(raw)} overlay={overlay} />
        <ManualEntry busy={snapshot.inFlight} onSubmit={(code) => (machine ? machine.submitManual(code) : Promise.resolve("ignored"))} />
        {offlineSnapshot ? (
          <SyncStatus
            snapshot={offlineSnapshot}
            needsReview={log?.needsReview().length ?? 0}
            onReview={() => router.push({ pathname: "/door/[eventId]/review", params: { eventId } })}
            onSignIn={signInAgain}
          />
        ) : null}
        {offlineSnapshot && door ? (
          <DoorSettings snapshot={offlineSnapshot} onVibrate={(on) => door.setVibrate(on)} onOffline={(on) => door.setEnabled(on)} />
        ) : null}
        {logError ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {`The offline door couldn’t open for this event: ${logError}`}
          </AppText>
        ) : null}
        {data ? (
          <RecentScans
            entries={data.recent}
            refreshing={summary.refreshing}
            refreshFailed={summary.refreshFailed}
            onRefresh={() => void summary.refreshNow()}
            onUndo={(entry) => openUndo(entry, null)}
            timeZone={zone}
          />
        ) : null}
      </Screen>
      <UndoSheet target={undoTarget} timeZone={zone} onClose={closeUndo} onSubmit={submitUndo} onSignIn={signInAgain} />
    </>
  );
}

const styles = StyleSheet.create({
  checking: { flexGrow: 1, justifyContent: "center", rowGap: space(0.5), padding: space(2) },
});

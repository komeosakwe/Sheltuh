import { useKeepAwake } from "expo-keep-awake";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, StyleSheet, View, type ScrollViewInstance, type TextInputInstance, type TextInstance } from "react-native";
import { undoCheckIn } from "~/api/check-ins";
import { useApiClient } from "~/api/useApiClient";
import { useSavedEventZone } from "~/door/cached-door-events";
import { CameraScanner } from "~/door/CameraScanner";
import { doorProblemOf } from "~/door/check-in-errors";
import { Counters, CountsUnavailable, FewScanned } from "~/door/Counters";
import { DoorSettings } from "~/door/DoorSettings";
import { ManualEntry } from "~/door/ManualEntry";
import { useOfflineDoor } from "~/door/offline/OfflineDoorProvider";
import { useEventLog } from "~/door/offline/useEventLog";
import { OfflineBanner, SyncStatus } from "~/door/OfflineStatus";
import { RecentScans } from "~/door/RecentScans";
import { ResultPanel } from "~/door/ResultPanel";
import { isSignInExpired } from "~/door/scan-errors";
import { SessionCheck } from "~/door/SessionCheck";
import { undoErrorOutcome, type UndoOutcome } from "~/door/undo-reason";
import { UndoSheet } from "~/door/UndoSheet";
import { useCheckInSummary } from "~/door/useCheckInSummary";
import { useDoorScanner } from "~/door/useDoorScanner";
import { useOnline } from "~/door/useOnline";
import { useRecheck } from "~/door/useRecheck";
import { useScreenReader } from "~/door/useScreenReader";
import { eventZone, formatEventDateTimeRange, zoneSuffix, type CheckInResult, type UndoTarget } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen, SCREEN_CONTENT_TOP } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/** Said on the door when its store can't be used: online scans still work, the guard doesn't. */
export const NO_GUARD = "Copies of earlier offline let-ins can’t be refused on this phone: its storage couldn’t be opened.";

/** Said when Sheltüh undid a check-in but this phone couldn't forget it admitted the ticket. */
export function notForgotten(codeLast4: string | null): string {
  const ticket = codeLast4 ? `code ends ${codeLast4}` : "the ticket";
  return `Undone on Sheltüh, but this phone couldn’t clear its record of ${ticket}. Offline, it may still refuse it.`;
}

/**
 * An event's door (docs/design/check-in.md; the native app plan §2.1): the counters, the camera scanner and its
 * result panel, typing a code, the Offline door, recent scans and undo. The screen stays awake while it's open.
 * Only an answer that this account can't check in here (401, 403, 404, 409) closes the door; without a
 * connection it stays open, so the Offline door can be used after a relaunch.
 */
export default function EventDoorScreen() {
  useKeepAwake();
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const router = useRouter();
  const recheck = useRecheck();
  const api = useApiClient();
  const palette = usePalette();
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  const offlineSnapshot = offline?.snapshot;
  const { log, error: logError } = useEventLog(eventId);
  const screenReader = useScreenReader();
  const fieldRef = useRef<TextInputInstance>(null);
  const recentRef = useRef<TextInstance>(null);
  // Where the screen is scrolled to, and where the camera's slot starts in it: after a typed code, the slot (where
  // the result shows) is scrolled back down into view if typing scrolled it up under the header.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolledTo = useRef(0);
  const cameraTop = useRef<number | null>(null);
  const revealScanner = () => {
    const top = cameraTop.current;
    if (top !== null && scrolledTo.current > top) scrollRef.current?.scrollTo({ y: top, animated: false });
  };

  const summary = useCheckInSummary(api, eventId);
  const savedZone = useSavedEventZone(eventId);
  // Sheltüh's copy of the event first; without it (offline), the zone saved with the picker's list.
  const zone = eventZone(summary.summary?.event.timeZone ?? savedZone);
  const { adjustCheckedIn, scheduleRefresh, load: reloadSummary } = summary;
  const online = useOnline(
    useCallback(() => {
      announceQueued("Back online.");
      void reloadSummary();
    }, [reloadSummary]),
  );

  const [lastResultAt, setLastResultAt] = useState(-Infinity);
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
  const [touching, setTouching] = useState(false);
  const [forgetFailed, setForgetFailed] = useState<string | null>(null);

  const display = snapshot.display;
  const resultId = display.kind === "result" ? display.id : null;

  // The panel's countdown waits while a finger is on it, while the undo it opened is open, and whenever a screen
  // reader is on (VoiceOver users dismiss it themselves; Recent scans keeps every answer). Each new panel starts
  // unpaused in the machine, so this is applied again per panel.
  useEffect(() => {
    machine?.setPaused(touching || undoFromPanel !== null || screenReader);
  }, [machine, touching, undoFromPanel, screenReader, resultId]);

  // A result appearing quiets the count's announcement for a moment; one going sends VoiceOver to the field
  // (or to Recent scans, after an undo).
  const focusAfter = useRef<"field" | "recent" | null>(null);
  const shownBefore = useRef<number | null>(null);
  useEffect(() => {
    const before = shownBefore.current;
    shownBefore.current = resultId;
    if (resultId !== null && resultId !== before) setLastResultAt(Date.now());
    if (before !== null && resultId === null && screenReader) {
      const target = focusAfter.current ?? "field";
      focusAfter.current = null;
      focusOn(target === "recent" ? recentRef : fieldRef);
    }
  }, [resultId, screenReader]);

  // Said as they change, after whatever VoiceOver is saying: going offline, the sync done, new ones to review.
  const pending = offlineSnapshot?.pending ?? 0;
  const reviews = log?.needsReview().length ?? 0;
  const said = useRef({ online, pending, reviews });
  useEffect(() => {
    const before = said.current;
    said.current = { online, pending, reviews };
    if (before.online && !online) announceQueued("You’re offline.");
    if (before.pending > 0 && pending === 0) announceQueued("All offline let-ins synced.");
    if (reviews > before.reviews) announceQueued(reviews === 1 ? "1 offline let-in needs review." : `${reviews} offline let-ins need review.`);
  }, [online, pending, reviews]);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/door"));

  function openUndo(target: UndoTarget, fromPanel: number | null) {
    setUndoFromPanel(fromPanel);
    setUndoTarget(target);
  }

  function closeUndo() {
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
        announceQueued(`Check-in undone. ${result.ticket.ticketTypeName}, code ends ${result.ticket.codeLast4}.`);
      } else {
        announceQueued("That check-in was already undone.");
      }
      // Either way Sheltüh no longer counts it: scanning the ticket again should go to Sheltüh, even offline, so this
      // phone forgets it admitted it. If the phone can't save that, the undo still stands, but the guard keeps
      // refusing the code offline: said, so the door knows why.
      void log?.forgetAdmission(target.checkInId).catch(() => {
        const words = notForgotten(target.codeLast4);
        setForgetFailed(words);
        announceQueued(words);
      });
      const fromPanel = undoFromPanel;
      closeUndo();
      focusAfter.current = "recent";
      // Undone from an Already-checked-in panel: that refusal no longer holds, so the panel goes.
      if (fromPanel !== null) machine?.dismiss(fromPanel);
      else if (screenReader) focusOn(recentRef);
      scheduleRefresh();
      return { ok: true };
    } catch (error) {
      return undoErrorOutcome(error);
    }
  }

  // Only an answer that this account can't check in here closes the door, on the first load or any refresh after
  // it (the numbers from before don't keep it open). No connection, or a 5xx, keeps it open.
  const firstError = summary.summary === null ? summary.firstError : null;
  const problem = summary.terminalError ? doorProblemOf(summary.terminalError) : firstError ? doorProblemOf(firstError) : null;
  if (problem && problem.action !== "retry") {
    return (
      <>
        <AppHeader title="Door check-in" back={{ label: "Your events", onPress: back }} />
        <Screen>
          {summary.reopening ? (
            // The session checked out; Sheltüh hasn't answered for the event yet. Still closed.
            <AppText tone="muted" accessibilityLiveRegion="polite">
              Checking…
            </AppText>
          ) : summary.reopenFailed ? (
            <StateMessage
              alert
              title="Couldn’t reach Sheltüh"
              body="The door stays closed until Sheltüh answers. Check your connection, then try again."
              action={{ label: "Try again", onPress: summary.retryFirstLoad }}
            />
          ) : problem.action === "recheck" ? (
            <SessionCheck onValid={summary.retryFirstLoad} />
          ) : (
            <StateMessage alert title={problem.title} body={problem.body} action={{ label: "Back to your events", onPress: back }} />
          )}
        </Screen>
      </>
    );
  }

  // The guard has to be open before a code is checked (so an unsynced let-in is refused); a store that can't be
  // used doesn't hold the door, but says what that costs.
  const storeFailed = offlineSnapshot?.status === "error" || logError !== null;
  const doorReady = !offline || log !== null || storeFailed;

  const overlay =
    display.kind === "result" && machine ? (
      <ResultPanel
        key={display.id}
        result={display.result}
        retrying={display.retrying}
        saving={snapshot.inFlight && !display.retrying && display.result.kind === "offline"}
        timeZone={zone}
        onRetry={() => machine.retry()}
        onDismiss={() => machine.dismiss()}
        onSignIn={() => recheck(() => machine.retry())}
        onBack={back}
        onLetInOffline={() => void machine.letInOffline()}
        onUndo={(target) => openUndo(target, display.id)}
        onPauseChange={setTouching}
        screenReader={screenReader}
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
        scrollRef={scrollRef}
        onScroll={(event) => {
          scrolledTo.current = event.nativeEvent.contentOffset.y;
        }}
        refreshControl={
          data ? <RefreshControl refreshing={summary.refreshing} onRefresh={() => void summary.refreshNow()} tintColor={palette.foreground} /> : undefined
        }
      >
        {data ? (
          <>
            <AppText tone="muted">{`${formatEventDateTimeRange(data.event.startsAt, data.event.endsAt, zone)}${zoneSuffix(zone, data.event.state, data.event.startsAt)}`}</AppText>
            <Counters
              summary={data}
              updatedAt={summary.updatedAt}
              refreshFailed={summary.refreshFailed}
              unsynced={log?.pending() ?? 0}
              lastResultAt={lastResultAt}
            />
            <FewScanned summary={data} unsynced={log?.pending() ?? 0} />
          </>
        ) : problem ? (
          <CountsUnavailable onRetry={summary.retryFirstLoad} signInExpired={isSignInExpired(firstError)} />
        ) : (
          <AppText tone="muted" accessibilityLiveRegion="polite">
            Loading check-in…
          </AppText>
        )}
        {!doorReady ? (
          <AppText tone="muted" accessibilityLiveRegion="polite">
            Getting the door ready…
          </AppText>
        ) : null}
        {storeFailed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {NO_GUARD}
          </AppText>
        ) : null}
        {forgetFailed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {forgetFailed}
          </AppText>
        ) : null}
        <View
          testID="door-scanner"
          onLayout={(event) => {
            cameraTop.current = SCREEN_CONTENT_TOP + event.nativeEvent.layout.y;
          }}
        >
          <CameraScanner
            accepting={doorReady && undoTarget === null && (machine?.acceptingDecodes ?? false)}
            onDecoded={(raw) => machine?.submitDecoded(raw)}
            overlay={overlay}
          />
        </View>
        <ManualEntry
          busy={snapshot.inFlight}
          notReady={!doorReady}
          inputRef={fieldRef}
          onSubmit={(code) => {
            if (!machine || !doorReady) return Promise.resolve("ignored");
            revealScanner();
            return machine.submitManual(code);
          }}
        />
        {offlineSnapshot ? (
          <SyncStatus
            snapshot={offlineSnapshot}
            needsReview={reviews}
            onReview={() => router.push({ pathname: "/door/[eventId]/review", params: { eventId } })}
            onSignIn={() => recheck(() => door?.wake())}
          />
        ) : null}
        {offlineSnapshot && door ? (
          <DoorSettings snapshot={offlineSnapshot} onVibrate={(on) => door.setVibrate(on)} onOffline={(on) => door.setEnabled(on)} />
        ) : null}
        {data ? (
          <RecentScans
            entries={data.recent}
            refreshing={summary.refreshing}
            refreshFailed={summary.refreshFailed}
            onRefresh={() => void summary.refreshNow()}
            onUndo={(entry) => openUndo(entry, null)}
            timeZone={zone}
            headerRef={recentRef}
          />
        ) : null}
      </Screen>
      <UndoSheet target={undoTarget} timeZone={zone} onClose={closeUndo} onSubmit={submitUndo} onSignIn={() => recheck(() => undefined)} />
    </>
  );
}

const styles = StyleSheet.create({
  checking: { flexGrow: 1, justifyContent: "center", rowGap: space(0.5), padding: space(2) },
});

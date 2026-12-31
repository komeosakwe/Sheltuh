"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { NotApprovedOrganiser } from "@/components/analytics/AnalyticsGate";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState, Notice } from "@/components/ui/Section";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { undoCheckIn } from "@/lib/api/check-ins";
import { ApiError, type GetToken } from "@/lib/api/client";
import type { CheckInResult } from "@/lib/api/types";
import { resultAnnouncement, toneOf, type DoorResult, type UndoTarget } from "@/lib/check-in/door-copy";
import { canVibrate, DoorSound, vibrateFor } from "@/lib/check-in/feedback";
import { FEW_SCANNED_MEANS, fewScannedAtDoor, fewScannedNotice } from "@/lib/check-in/low-scans";
import { eventZone } from "@/lib/format";
import { withNext } from "@/lib/safe-next-path";
import { CheckInCounters, CheckInTitle } from "./CheckInHeader";
import DoorSettings from "./DoorSettings";
import DoorTicketTypes from "./DoorTicketTypes";
import HowCheckInWorks from "./HowCheckInWorks";
import ManualEntry from "./ManualEntry";
import OfflineBanner, { useOnline } from "./OfflineBanner";
import RecentScans from "./RecentScans";
import ResultPanel from "./ResultPanel";
import Scanner, { cameraProblemAnnouncement } from "./Scanner";
import UndoCheckInDialog, { undoErrorOutcome, type UndoDialogOutcome } from "./UndoCheckInDialog";
import { useAnnouncer } from "./useAnnouncer";
import { useCamera } from "./useCamera";
import { useCheckInSummary } from "./useCheckInSummary";
import { SOUND_PREF_KEY, useDoorPref, VIBRATE_PREF_KEY } from "./useDoorPref";
import { useDoorScan } from "./useDoorScan";
import { ADMIN_WAY_BACK, type DoorWayBack } from "./way-back";

const noSubscribe = () => () => {};

export const pageClass = "mx-auto w-full max-w-xl px-4 pt-2 pb-12 sm:px-6 md:max-w-6xl md:px-8 md:pt-4 md:pb-16";

/** The page's path, for sign-in to come back to. */
export function checkInPath(eventId: string): string {
  return `/dashboard/${encodeURIComponent(eventId)}/check-in`;
}

type FocusTarget = "stop" | "start" | "state-heading" | "recent-heading" | null;

const CAMERA_ON = "Camera on. Hold the ticket’s QR code inside the frame.";

/**
 * The door scanner once the viewer is an approved organiser
 * (docs/design/check-in.md §5.A1–§5.A13): counters, the scanner slot, manual
 * entry, settings, ticket types, recent scans and undo.
 */
export default function DoorConsole({
  eventId,
  getToken,
  doorRef,
  wayBack,
}: {
  eventId: string;
  getToken: GetToken;
  /** "← Your events", or the admin door list for an admin. */
  wayBack: DoorWayBack;
  /** The door wrapper, scrolled to the top on Start camera. */
  doorRef: RefObject<HTMLDivElement | null>;
}) {
  const returnTo = checkInPath(eventId);
  const summary = useCheckInSummary(eventId, getToken);
  // The door's clock: scan and check-in times in the event's zone (Melbourne until the summary loads, or without one).
  const zone = eventZone(summary.summary?.event.timeZone);
  const { scheduleRefresh, adjustCheckedIn, load: reloadSummary } = summary;
  const online = useOnline();
  const [vibrateOn, setVibrateOn] = useDoorPref(VIBRATE_PREF_KEY, true);
  const [soundOn, setSoundOn] = useDoorPref(SOUND_PREF_KEY, false);
  const vibrateSupported = useSyncExternalStore(noSubscribe, canVibrate, () => false);
  const [sound] = useState(() => new DoorSound());
  const [assertive, announceAssertive] = useAnnouncer();
  const [polite, announcePolite] = useAnnouncer();
  const [undoTarget, setUndoTarget] = useState<UndoTarget | null>(null);
  /** The result panel the open undo came from (its display id), or null (Recent scans, or closed). */
  const undoPanelId = useRef<number | null>(null);
  /** Whether focus or a pointer is inside the result panel, as it last reported. */
  const panelPaused = useRef(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const stopButtonRef = useRef<HTMLButtonElement>(null);
  const stateHeadingRef = useRef<HTMLHeadingElement>(null);
  const recentHeadingRef = useRef<HTMLHeadingElement>(null);
  /**
   * Where focus goes once a change is on screen. It's state, set with the change, so only the render that
   * shows it acts on it: a flag in a ref could be used up by an earlier render's effect still waiting to run
   * (Start camera tapped just as the counts came in, on a busy phone), on a button about to be replaced.
   */
  const [focusTo, setFocusTo] = useState<{ target: NonNullable<FocusTarget> } | null>(null);

  useEffect(() => () => sound.close(), [sound]);

  const onResultShown = useCallback(
    (result: DoorResult) => {
      const tone = toneOf(result);
      if (vibrateOn) vibrateFor(tone);
      if (soundOn) sound.play(tone);
      announceAssertive(resultAnnouncement(result, zone));
    },
    [announceAssertive, sound, soundOn, vibrateOn, zone],
  );

  const onServerResult = useCallback(
    (result: CheckInResult) => {
      if (result.outcome === "admitted") adjustCheckedIn(1);
      scheduleRefresh();
    },
    [adjustCheckedIn, scheduleRefresh],
  );

  const onPanelFocusLost = useCallback(() => slotRef.current?.focus(), []);

  const scan = useDoorScan({ eventId, getToken, onResultShown, onServerResult, onPanelFocusLost, panelRef });
  const { setPaused: setScanPaused } = scan;

  // The panel's auto-return waits while focus or a pointer is inside it, and while the undo it opened is open
  // (focus is in the dialog then, not the panel).
  const onPanelPauseChange = useCallback(
    (paused: boolean) => {
      panelPaused.current = paused;
      setScanPaused(paused || undoPanelId.current !== null);
    },
    [setScanPaused],
  );

  function openUndo(target: UndoTarget, fromPanel: number | null) {
    undoPanelId.current = fromPanel;
    if (fromPanel !== null) setScanPaused(true);
    setUndoTarget(target);
  }

  function closeUndo() {
    if (undoPanelId.current !== null) {
      undoPanelId.current = null;
      setScanPaused(panelPaused.current);
    }
    setUndoTarget(null);
  }
  const camera = useCamera({
    videoRef,
    slotRef,
    onDecode: scan.submitDecoded,
    accepting: scan.acceptingDecodes,
    covered: scan.display.kind !== "none",
  });

  // Moves focus only where §5.A13 says: Start ↔ Stop, error headings, the Recent scans heading after an undo.
  const focusOn = useEffectEvent((target: NonNullable<FocusTarget>) => {
    const element =
      target === "stop"
        ? stopButtonRef.current
        : target === "start"
          ? startButtonRef.current
          : target === "state-heading"
            ? stateHeadingRef.current
            : undoTarget === null
              ? recentHeadingRef.current
              : null;
    element?.focus();
  });

  // A camera problem is announced politely (focus alone only reads its heading, and "No camera found" has no
  // button to land on). If the control that had focus went with the old state (Stop camera when the scanner
  // fails while live), focus goes to the problem's heading rather than the page.
  // The scanner restarting itself after a stall, or going on after an interruption, is said too, and focus follows
  // its controls the same way.
  const previousCameraState = useRef(camera.state);
  const restarting = useRef(false);
  useEffect(() => {
    const before = previousCameraState.current;
    previousCameraState.current = camera.state;
    if (before === camera.state) return;
    const restarted = (restarting.current || before === "stalled") && camera.state === "live";
    restarting.current = before === "live" && camera.state === "starting";
    const problem = cameraProblemAnnouncement(camera.state);
    if (!problem && !restarting.current && !restarted) return;
    announcePolite(problem ?? (restarted ? CAMERA_ON : "The camera stopped. Starting it again…"));
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    // This render shows the new state's controls: focus moves now.
    focusOn(problem ? "state-heading" : restarted ? "stop" : "start");
  }, [announcePolite, camera.state]);

  // "Checking…" (shown once a request takes over 250ms) is said politely; the result follows assertively.
  const checkingShown = scan.display.kind === "checking" && scan.display.showText;
  useEffect(() => {
    if (checkingShown) announcePolite("Checking…");
  }, [announcePolite, checkingShown]);

  const counts = summary.summary;
  const now = useMinuteNow();
  // Not while the counts can't refresh: other phones may have scanned plenty since.
  const fewScanned =
    counts !== null && now !== null && !summary.refreshFailed && fewScannedAtDoor(counts, counts.event, now);
  const fewScannedSaid = useRef(false);
  useEffect(() => {
    if (!fewScanned || fewScannedSaid.current) return;
    fewScannedSaid.current = true;
    announcePolite(`Few tickets are checked in. ${FEW_SCANNED_MEANS}`);
  }, [announcePolite, fewScanned]);

  useEffect(() => {
    if (focusTo) focusOn(focusTo.target);
  }, [focusTo]);

  // Coming back online: say so, and catch the counts up.
  useEffect(() => {
    function onOnline() {
      announcePolite("Back online.");
      void reloadSummary();
    }
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [announcePolite, reloadSummary]);

  async function startCamera() {
    if (soundOn) sound.unlock();
    const door = doorRef.current;
    if (door) window.scrollTo({ top: door.getBoundingClientRect().top + window.scrollY, behavior: "instant" });
    // Start camera is replaced by the busy "Starting…" button: keep focus on it, not the page.
    setFocusTo({ target: "start" });
    const next = await camera.start();
    if (next === "live") {
      setFocusTo({ target: "stop" });
      announcePolite(CAMERA_ON);
    } else if (next === "paused") {
      setFocusTo({ target: "start" });
    } else {
      // Every other outcome is a problem with a focusable heading (announced by the effect above).
      setFocusTo({ target: "state-heading" });
    }
  }

  function stopCamera() {
    camera.stop();
    setFocusTo({ target: "start" });
    announcePolite("Camera off.");
  }

  async function submitUndo(entry: UndoTarget, reason: string): Promise<UndoDialogOutcome> {
    try {
      const result = await undoCheckIn(eventId, entry.checkInId, reason, getToken);
      if (result.outcome === "superseded") {
        return {
          ok: false,
          notice: "This ticket was checked in again since. Close this and undo the newer check-in instead.",
        };
      }
      if (result.outcome === "undone") {
        adjustCheckedIn(-1);
        announcePolite(`Check-in undone. ${result.ticket.ticketTypeName}, code ends ${result.ticket.codeLast4}.`);
      } else {
        announcePolite("That check-in was already undone.");
      }
      setFocusTo({ target: "recent-heading" });
      // Undone from an Already-checked-in panel: that refusal no longer holds, so the panel goes (if it's
      // still the one showing). Scanning the ticket again now admits it.
      const fromPanel = undoPanelId.current;
      closeUndo();
      if (fromPanel !== null) scan.dismiss(fromPanel);
      scheduleRefresh();
      return { ok: true };
    } catch (error) {
      return undoErrorOutcome(error);
    }
  }

  const firstError = summary.summary === null ? summary.firstError : null;
  if (firstError) {
    return (
      <div className={pageClass}>
        <FirstLoadError error={firstError} returnTo={returnTo} wayBack={wayBack} onRetry={summary.retryFirstLoad} />
      </div>
    );
  }

  const display = scan.display;
  const overlay =
    display.kind === "result" ? (
      <ResultPanel
        key={display.id}
        result={display.result}
        retrying={display.retrying}
        returnTo={returnTo}
        wayBack={wayBack}
        panelRef={panelRef}
        onRetry={scan.retry}
        onDismiss={() => scan.dismiss()}
        onUndo={(target) => openUndo(target, display.id)}
        onPauseChange={onPanelPauseChange}
        timeZone={zone}
      />
    ) : display.kind === "checking" && display.showText ? (
      <div className="relative [grid-area:1/1] flex flex-col justify-center gap-1 bg-background p-4">
        <p className="font-heading text-2xl">Checking…</p>
        <p className="text-base text-muted">Code ends {display.code.slice(-4)}</p>
      </div>
    ) : null;

  const data = summary.summary;
  return (
    <>
      <OfflineBanner online={online} />
      <div className={pageClass}>
        <CheckInTitle summary={data} wayBack={wayBack} />
        <div className="md:mt-6 md:grid md:grid-cols-12 md:grid-rows-[auto_auto_1fr] md:gap-x-8 md:gap-y-8">
          <div className="mt-3 md:col-span-5 md:col-start-8 md:row-start-1 md:mt-0">
            <CheckInCounters summary={data} updatedAt={summary.updatedAt} refreshFailed={summary.refreshFailed} />
            {fewScanned && (
              <div className="mt-3">
                <Notice>{fewScannedNotice(counts)}</Notice>
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-col gap-4 md:col-span-7 md:col-start-1 md:row-span-2 md:row-start-1 md:mt-0">
            <Scanner
              camera={camera}
              videoRef={videoRef}
              slotRef={slotRef}
              startButtonRef={startButtonRef}
              stopButtonRef={stopButtonRef}
              stateHeadingRef={stateHeadingRef}
              onStart={() => void startCamera()}
              onStop={stopCamera}
              onToggleTorch={() => void camera.toggleTorch()}
              overlay={overlay}
            />
            <ManualEntry
              busy={scan.inFlight}
              inputRef={inputRef}
              onSubmit={scan.submitManual}
              onGesture={() => {
                if (soundOn) sound.unlock();
              }}
            />
            <DoorSettings
              vibrateSupported={vibrateSupported}
              vibrate={vibrateOn}
              sound={soundOn}
              onVibrateChange={setVibrateOn}
              onSoundChange={(on) => {
                setSoundOn(on);
                if (on) sound.unlock();
              }}
            />
          </div>
          <div className="mt-8 flex flex-col gap-8 md:col-span-5 md:col-start-8 md:row-span-2 md:row-start-2 md:mt-0">
            {data && <DoorTicketTypes types={data.byTicketType} />}
            {data && (
              <RecentScans
                entries={data.recent}
                refreshing={summary.refreshing}
                refreshFailed={summary.refreshFailed}
                headingRef={recentHeadingRef}
                onRefresh={() => void summary.refreshNow()}
                onUndo={(entry) => openUndo(entry, null)}
                timeZone={zone}
              />
            )}
          </div>
          <div className="mt-8 md:col-span-7 md:col-start-1 md:row-start-3 md:mt-0">
            <HowCheckInWorks />
          </div>
        </div>
      </div>

      <UndoCheckInDialog entry={undoTarget} returnTo={returnTo} onClose={closeUndo} onSubmit={submitUndo} timeZone={zone} />

      <p aria-live="assertive" aria-atomic="true" className="sr-only" data-testid="result-announcer">
        {assertive}
      </p>
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="status-announcer">
        {polite}
      </p>
    </>
  );
}

/** §5.A1: the summary's first load failed, so there's nothing to check in against. */
function FirstLoadError({
  error,
  returnTo,
  wayBack,
  onRetry,
}: {
  error: unknown;
  returnTo: string;
  wayBack: DoorWayBack;
  onRetry: () => void;
}) {
  const status = error instanceof ApiError ? error.status : null;
  if (status === 401) {
    return (
      <EmptyState
        headingLevel={1}
        title="Sign in to check people in"
        action={
          <ButtonLink size="lg" href={withNext("/login", returnTo)}>
            Sign in
          </ButtonLink>
        }
      />
    );
  }
  if (status === 403) {
    return (
      <>
        <h1 className="display-md mb-8">Door check-in</h1>
        <NotApprovedOrganiser need="check people in at the door" />
      </>
    );
  }
  if (status === 404) {
    return (
      <EmptyState
        headingLevel={1}
        title="Event not found"
        action={
          <ButtonLink variant="outline" size="lg" href={wayBack.href}>
            {wayBack.backTo}
          </ButtonLink>
        }
      >
        {wayBack === ADMIN_WAY_BACK
          ? "It may have been deleted, or it isn’t a Sheltüh-run event. Admins check people in only at Sheltüh-run (platform-managed) organisers’ events; organisers run their own doors."
          : "It may have been deleted, or it belongs to another organiser account. Only the organiser who owns an event can check people in."}
      </EmptyState>
    );
  }
  return (
    <EmptyState
      headingLevel={1}
      title="Couldn’t load check-in"
      action={
        <Button size="lg" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      Check your connection, then try again.
    </EmptyState>
  );
}
